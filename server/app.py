"""One-process FastAPI server; question payloads never enter application logs."""

from __future__ import annotations

import asyncio
import gzip
import hashlib
import json
import os
import re
import secrets
import sqlite3
import time
from collections import deque
from contextlib import asynccontextmanager
from datetime import datetime, timezone
from pathlib import Path
from typing import Awaitable, Callable, Literal
from uuid import UUID

import httpx
import anyio
from fastapi import FastAPI, HTTPException, Query, Request
from fastapi.exceptions import RequestValidationError
from fastapi.responses import FileResponse, JSONResponse, Response, StreamingResponse
from pydantic import BaseModel, ConfigDict, Field, field_validator, model_validator

from .answers import ANSWER_BUDGET_SECONDS, DEFAULT_MODEL, ProviderFailure, assemble_answer, attribution_clarification, generate_answer, guest_reading_result, model_options, sources_only, unsupported_result
from .diagnostics import Diagnostics
from .current_facts import partial_fact
from .evidence_selection import empty_answer, select_evidence
from .query_context import uses_previous_question
from .answer_contract import VERSION as ANSWER_CONTRACT_VERSION, engine_fingerprint
from .retrieval import ContextIndex
from .admission import AdmissionError, HEADER
from .quota import QuotaAdmission
from . import paid_course
from .query_records import QueryRecorder
from .ops_records import OpsRecorder, archived_answer, share_word
from .originals import originals
from .curate import CURATE_BODY_LIMIT, CURATE_HEADER, CurateRequest, curate_question, verify_curate_proof

ROOT = Path(__file__).resolve().parents[1]
Intent = Literal["understand", "apply", "find"]
STREAM_HEARTBEAT_SECONDS = 5
# SSE comments keep connections active without inventing progress or exposing
# model reasoning. Padding also flushes small frames through buffering proxies.
STREAM_HEARTBEAT = ": keep-alive " + " " * 16384 + "\n\n"


class CleanupStreamingResponse(StreamingResponse):
    """Release admission resources even if sending headers fails first."""
    def __init__(self, content, *, on_close: Callable[[], Awaitable[None]], **kwargs):
        super().__init__(content, **kwargs)
        self.on_close = on_close

    async def __call__(self, scope, receive, send):
        try:
            await super().__call__(scope, receive, send)
        finally:
            await self.on_close()


class HistoryItem(BaseModel):
    model_config = ConfigDict(extra="forbid")
    question: str = Field(max_length=2000)
    summary: str = Field(max_length=1500)


class OriginalsRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")
    question: str = Field(min_length=1, max_length=300)


class AskRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")
    question: str = Field(min_length=1, max_length=2000)
    context: str = Field(default="", max_length=2500)
    intent: Intent = "understand"
    history: list[HistoryItem] = Field(default_factory=list, max_length=6)
    paid_course_notice: Literal["v1"] | None = None
    ai_consent_model: str | None = Field(default=None, min_length=1, max_length=128)
    # App pages loaded before 2026-11-22 send the backup model their consent named. There is no
    # backup model any more: the field is accepted and ignored.
    ai_consent_backup: str | None = Field(default=None, min_length=1, max_length=128)
    query_log_notice: Literal["v1", "v3", "v4"] | None = None
    conversation_id: str | None = Field(default=None, max_length=36)

    @field_validator("conversation_id")
    @classmethod
    def canonical_conversation(cls, value):
        if value is not None and str(UUID(value)) != value:
            raise ValueError("Invalid conversation UUID")
        return value

    @model_validator(mode="after")
    def ops_notice_requires_conversation(self):
        if self.query_log_notice in {"v3", "v4"} and self.conversation_id is None:
            raise ValueError("Conversation UUID required")
        return self

    @field_validator("question")
    @classmethod
    def nonblank_question(cls, value):
        value = value.strip()
        if not value:
            raise ValueError("Blank question")
        return value


class RateLimiter:
    """Bounded, short-lived salted counters; no request text or raw IP storage."""
    def __init__(self, limit: int = 12):
        self.limit = limit
        self.salt = secrets.token_bytes(16)
        self.buckets = {}

    def allow(self, address: str, route: str, multiplier: int = 1) -> bool:
        now = time.monotonic()
        key = hashlib.sha256(self.salt + address.encode() + route.encode()).digest()
        if len(self.buckets) >= 3000:
            self.buckets = {key: bucket for key, bucket in self.buckets.items() if bucket and bucket[-1] > now - 60}
        if key not in self.buckets and len(self.buckets) >= 3000:
            return False
        bucket = self.buckets.setdefault(key, deque())
        while bucket and bucket[0] <= now - 60:
            bucket.popleft()
        if len(bucket) >= self.limit * multiplier:
            return False
        bucket.append(now)
        return True


def sse(event: str, data: dict) -> str:
    return "event: " + event + "\ndata: " + json.dumps(data, ensure_ascii=False, separators=(",", ":")) + "\n\n"


FAILURES = {
    "provider_busy": "模型暂时繁忙，已保留检索到的材料。稍后可以再试。",
    "model_unavailable": "模型服务暂时不可用，已保留检索到的材料。",
    "provider_timeout": "回答等待超时，已保留检索到的材料。稍后可以再试。",
    "provider_unavailable": "模型服务连接失败，已保留检索到的材料。稍后可以再试。",
    "invalid_answer": "这次回答未通过来源核对，已保留检索到的材料。可以换一种问法再试。",
}


def map_candidates(passages) -> list[dict]:
    """Every candidate, by source id and the key of its public material (the folder and file name
    under corpus/, without the extension), so the answer map can light it up; discovery-only
    entries have no material and an empty key."""
    rows = []
    for passage in passages:
        path = str(passage.evidence.get("source_path") or "")
        key = re.sub(r"\.(md|json)$", "", path.removeprefix("corpus/")) if path.startswith("corpus/") else ""
        rows.append({"id": passage.source["id"], "key": key})
    return rows


def answer_approach(intent: str, passages, cards: list[dict]) -> dict:
    """Public reading outline, not the model's private reasoning or a conclusion."""
    summaries = {
        "understand": "先对照相关原文，解释其中的关键关系，再检查它们在什么条件下成立。",
        "apply": "先对照资料和你提供的处境，区分材料中的观点、适用条件与AI的应用推演。",
        "find": "先挑选最值得读的出处，说明每份材料适合核对什么，以及可以从哪里开始。",
    }
    questions = list(dict.fromkeys(
        question for card in cards for question in card.get("diagnostic_questions", [])[:1]
    ))[:2]
    return {
        "summary": summaries[intent],
        "questions": questions,
        "sources": [{"id": passage.source["id"], "title": passage.source["title"]}
                    for passage in passages if not passage.discovery][:3],
        "note": "这是结合候选材料的整理方向，尚不是完整回答或已核验的结论。",
        # The judgment cards this answer draws on, and which candidates they rest on, for the map.
        "cards": [{"id": card["id"], "title": card["title"],
                   "source_ids": list(dict.fromkeys(i for row in card.get("source_roles", []) for i in row["source_ids"]))}
                  for card in cards],
    }


def read_answer_map(path: Path) -> tuple[bytes, bytes] | None:
    """A file of the answer map as stored and gzipped (scripts/build_answer_map.py); None when it is not there."""
    try:
        raw = path.read_bytes()
    except OSError:
        return None
    return raw, gzip.compress(raw, 9, mtime=0)


def create_app(context_root: Path | None = None, provider_transport=None, *, quota_store=None, query_record_transport=None) -> FastAPI:
    if quota_store is not None and context_root is None:
        raise ValueError("An injected quota store requires an explicit local/test context root")
    @asynccontextmanager
    async def lifespan(application):
        index = ContextIndex(context_root or ROOT / "data" / "context", require_lock=context_root is None)
        try:
            await asyncio.to_thread(index.load)
        except (FileNotFoundError, ValueError, OSError, sqlite3.Error):
            # A partial load must not make an invalid release look healthy.
            index = ContextIndex(context_root or ROOT / "data" / "context", require_lock=context_root is None)
        application.state.index = index
        # The semantic index as the store checked it (server/store.py): no passage is read to start.
        application.state.semantic = await asyncio.to_thread(index.semantic_index)
        # Built with each context update, beside the context it maps.
        beside = (context_root or ROOT / "data" / "context").parent
        application.state.answer_map = await asyncio.to_thread(read_answer_map, beside / "answer-map.json")
        application.state.answer_map_names = await asyncio.to_thread(read_answer_map, beside / "answer-map-names.json")
        application.state.limiter = RateLimiter(int(os.getenv("ASK_RATE_PER_MINUTE", "12")))
        application.state.slots = asyncio.Semaphore(max(1, min(6, int(os.getenv("ASK_CONCURRENCY", "3")))))
        application.state.originals_slots = asyncio.Semaphore(2)
        async with httpx.AsyncClient(
            timeout=httpx.Timeout(85, connect=10, pool=5),
            limits=httpx.Limits(max_connections=6, max_keepalive_connections=3),
            transport=provider_transport,
        ) as client:
            application.state.provider = client
            async with httpx.AsyncClient(limits=httpx.Limits(max_connections=4, max_keepalive_connections=2)) as quota_client:
                application.state.quota = QuotaAdmission(quota_client, store=quota_store)
                async with httpx.AsyncClient(limits=httpx.Limits(max_connections=2, max_keepalive_connections=1),
                                             transport=query_record_transport) as record_client:
                    application.state.query_records = QueryRecorder(record_client)
                    application.state.ops_records = OpsRecorder(record_client)
                    application.state.course = None
                    application.state.course_enabled = os.getenv("ASK_PAID_COURSE_ENABLED") == "true"
                    async def load_course():
                        application.state.course = await paid_course.load(index, application.state.semantic, os.getenv("AI_BUILDER_TOKEN", ""))
                    loader = None
                    if application.state.course_enabled and index.documents and ops_ready():
                        loader = asyncio.create_task(load_course())
                    try:
                        yield
                    finally:
                        if loader is not None:
                            loader.cancel()
                            await asyncio.gather(loader, return_exceptions=True)
                        await application.state.query_records.close()

    application = FastAPI(title="Ask Lizheng", lifespan=lifespan, docs_url=None, redoc_url=None, openapi_url=None)

    @application.exception_handler(RequestValidationError)
    async def invalid_input(request, exc):
        # FastAPI's default detail echoes the invalid input. Keep both errors
        # and any upstream logging integration free of questions/history.
        return JSONResponse(status_code=422, content={"message": "请填写问题，并把问题控制在 2000 字、背景控制在 2500 字以内。", "code": "invalid_input"})

    @application.exception_handler(HTTPException)
    async def http_error(request, exc):
        return JSONResponse(status_code=exc.status_code, content={"message": str(exc.detail), "code": "rate_limited" if exc.status_code == 429 else "unavailable"}, headers=exc.headers)

    @application.exception_handler(AdmissionError)
    async def admission_error(request, exc):
        headers = {"Cache-Control": "no-store"}
        if exc.code == "quota_exhausted" and exc.status == 429:
            headers["X-Ask-Error-Code"] = "quota_exhausted"
        return JSONResponse(status_code=exc.status, content=exc.payload(), headers=headers)

    @application.middleware("http")
    async def request_boundaries(request, call_next):
        if request.url.path == "/api/ask":
            size = request.headers.get("content-length")
            if size and (not size.isdigit() or int(size) > 80000):
                return JSONResponse(status_code=413, content={"message": "这次输入过长，请缩短问题或对话背景。", "code": "input_too_large"})
            # Enforce the body limit also for chunked requests. Replaying the
            # cached Starlette body lets FastAPI parse the exact checked bytes.
            body = bytearray()
            async for chunk in request.stream():
                body.extend(chunk)
                if len(body) > 80000:
                    return JSONResponse(status_code=413, content={"message": "这次输入过长，请缩短问题或对话背景。", "code": "input_too_large"})
            request._body = bytes(body)
        if request.url.path in {"/api/ask", "/api/quota"}:
            try:
                if request.url.path == "/api/quota":
                    async for chunk in request.stream():
                        if chunk:
                            raise AdmissionError("invalid_admission")
                body = await request.body() if request.url.path == "/api/ask" else b""
                request.state.principal = application.state.quota.verify(request.headers.get(HEADER), request.method, request.url.path, body)
            except AdmissionError as exc:
                return JSONResponse(status_code=exc.status, content=exc.payload(), headers={"Cache-Control": "no-store"})
        response = await call_next(request)
        response.headers["X-Content-Type-Options"] = "nosniff"
        response.headers["Referrer-Policy"] = "strict-origin-when-cross-origin"
        # The answer map is public and the same for everyone: the edge keeps it, so the start
        # screen draws it at once even while this service sleeps (see answer_map).
        if request.url.path.startswith("/api/") and request.url.path not in ("/api/answer-map", "/api/answer-map/names"):
            response.headers["Cache-Control"] = (
                "no-store, no-transform"
                if response.headers.get("content-type", "").startswith("text/event-stream")
                else "no-store"
            )
        return response

    def rate_check(request: Request, route: str, multiplier: int = 1, subject: str | None = None):
        address = subject or (request.client.host if request.client else "unknown")
        if not application.state.limiter.allow(address, route, multiplier):
            raise HTTPException(429, "提问有点密集，请稍等一分钟再试。", headers={"Retry-After": "60"})

    @application.get("/health")
    async def health():
        ready = bool(application.state.index.documents)
        return JSONResponse({"status": "ok" if ready else "unavailable", "context_ready": ready}, status_code=200 if ready else 503)

    @application.get("/api/meta")
    async def metadata():
        ready = bool(os.getenv("AI_BUILDER_TOKEN"))
        model = os.getenv("AI_MODEL", DEFAULT_MODEL)
        course = application.state.course
        course_status = {"paid_course_ready": course is not None,
                         "paid_course_semantic_ready": bool(course and course[1] is not application.state.semantic)} if application.state.course_enabled else {}
        return {**application.state.index.metadata(), **course_status, "model_ready": ready, "semantic_ready": application.state.semantic.ready,
                "answer_contract_version": ANSWER_CONTRACT_VERSION, "answer_engine_sha256": engine_fingerprint(),
                "model": model, "reasoning_effort": model_options(model).get("reasoning_effort"), "mode": "live" if ready else "search-only",
                "query_logging": {"enabled": bool(application.state.query_records.secret and application.state.quota.enabled and application.state.quota.ready), "retention_days": 30},
                # v4: answers may be published, as asked since 2026-10-05 (public_display "as_asked"; before,
                # "deidentified"). The situation is not kept (since 2026-10-04); pages say so when
                # context_archive is false.
                "ops_logging": {"enabled": ops_ready(), "retention": "until_deleted", "notice": "v4", "answer_archive": True,
                                "context_archive": False, "public_display": "as_asked"}}

    @application.get("/api/answer-map")
    async def answer_map(request: Request):
        """Every public material's light on the answer map the page draws while it answers. Kept
        an hour at the edge and served stale while this service wakes; a context update shows
        within the hour."""
        return map_file(request, application.state.answer_map)

    @application.get("/api/answer-map/names")
    async def answer_map_names(request: Request):
        """What each of those lights is: its title, original and nearest materials, read once a
        reader opens the map."""
        return map_file(request, application.state.answer_map_names)

    def map_file(request: Request, stored):
        if stored is None:
            return JSONResponse(status_code=404, content={"message": "暂时没有材料地图。", "code": "unavailable"}, headers={"Cache-Control": "no-store"})
        headers = {"Vary": "Accept-Encoding", "Cache-Control": "public, max-age=600, s-maxage=3600, stale-while-revalidate=604800"}
        if "gzip" in request.headers.get("accept-encoding", "").lower():
            return Response(stored[1], media_type="application/json", headers={**headers, "Content-Encoding": "gzip"})
        return Response(stored[0], media_type="application/json", headers=headers)

    def ops_ready():
        return bool(application.state.ops_records.enabled and application.state.ops_records.secret and application.state.query_records.secret
                    and application.state.quota.enabled and application.state.quota.ready)

    async def feed_request(request: Request, model_type):
        """Ops' feed route: a body signed for this route with the curate key, then parsed strictly."""
        token = os.getenv("AI_BUILDER_TOKEN", "")
        if not token:
            return None, None, JSONResponse(status_code=503, content={"code": "model_unavailable"})
        body = bytearray()
        async for chunk in request.stream():
            body.extend(chunk)
            if len(body) > CURATE_BODY_LIMIT:
                return None, None, JSONResponse(status_code=413, content={"code": "input_too_large"})
        verify_curate_proof(token, bytes(body), request.headers.get(CURATE_HEADER), path=request.url.path)
        try:
            return token, model_type.model_validate_json(bytes(body)), None
        except ValueError:
            return None, None, JSONResponse(status_code=422, content={"code": "invalid_input"})

    @application.post("/api/curate")
    async def curate(request: Request):
        """Ops' automatic feed: one question's public version. Signed with a key derived for this alone."""
        token, payload, failure = await feed_request(request, CurateRequest)
        if failure:
            return failure
        try:
            return await curate_question(application.state.provider, token, os.getenv("AI_MODEL", DEFAULT_MODEL), payload)
        except (ProviderFailure, TimeoutError) as exc:
            return JSONResponse(status_code=503, content={"code": getattr(exc, "code", "provider_timeout")})

    @application.get("/api/search")
    async def search(request: Request, q: str = Query(min_length=1, max_length=2000), intent: Intent = "find"):
        rate_check(request, "search", 3)
        if not q.strip():
            raise HTTPException(422, "请输入一个主题或问题。")
        passages = await asyncio.to_thread(application.state.index.retrieve, q, limit=8, intent=intent)
        sources = [p.source for p in passages]
        editions = application.state.index.knowledge.editions_for(sources)
        return {"sources": sources, **({"editions": editions} if editions else {})}

    @application.post("/api/originals")
    async def original_words(request: Request, payload: OriginalsRequest):
        """His own words on a question, with no model anywhere (docs/ORIGINALS.md): nothing is asked of a
        provider, counted against a reader's day, or kept. The text goes in the body, never in an address."""
        rate_check(request, "originals", 10)
        if not application.state.index.documents:
            raise HTTPException(503, "原文暂时无法读取，请稍后再试。")
        async with application.state.originals_slots:
            found = await asyncio.to_thread(originals, application.state.index, application.state.semantic, payload.question)
        return {"originals": found}

    @application.get("/api/quota")
    async def quota_status(request: Request):
        if not application.state.quota.enabled:
            return {"enabled": False}
        principal = request.state.principal
        rate_check(request, "quota", 3, principal.subject)
        return await application.state.quota.store.status(principal)

    @application.post("/api/ask")
    async def ask(request: Request, payload: AskRequest):
        current_model = os.getenv("AI_MODEL", DEFAULT_MODEL)
        if payload.ai_consent_model is not None and payload.ai_consent_model != current_model:
            return JSONResponse(status_code=409, content={"code": "ai_consent_changed", "model": current_model},
                                headers={"X-Ask-Error-Code": "ai_consent_changed"})
        principal = request.state.principal if application.state.quota.enabled else None
        archived = payload.query_log_notice in {"v3", "v4"}
        if (application.state.ops_records.enabled or archived) and not ops_ready():
            raise AdmissionError("ops_storage_unavailable", 503)
        if archived and (not principal or not principal.visitor or not principal.entrypoint):
            raise AdmissionError("invalid_admission")
        rate_check(request, "ask", subject=principal.subject if principal else None)
        try:
            await asyncio.wait_for(application.state.slots.acquire(), timeout=.1)
        except TimeoutError:
            raise HTTPException(503, "现在有几位读者正在提问，请稍等片刻再试。") from None
        try:
            reservation, initial_quota = await application.state.quota.reserve(principal)
        except BaseException:
            application.state.slots.release()
            raise

        generation_task = None
        quota_finished = False
        restricted_attempted = False
        resources_released = False
        slot_released = False
        record_created_at = datetime.now(timezone.utc).isoformat(timespec="milliseconds").replace("+00:00", "Z")
        record_started = time.monotonic()
        record_model = current_model
        record_status = "cancelled"
        ops_record_id = None
        record_answer = None
        record_error_code = "request_cancelled"
        record_duration_ms = None
        diagnostics = Diagnostics()
        record_diagnostics = None
        archive_confirmed = False
        # The topic words the model gave the answer, for its page's address only.
        answer_slug = ""
        # The answer's own page (<day>/<slug>), made as it was archived.
        record_page = None

        def release_slot():
            nonlocal slot_released
            if not slot_released:
                slot_released = True
                application.state.slots.release()

        async def finish_archive():
            nonlocal record_duration_ms, archive_confirmed, record_page, record_diagnostics
            if ops_record_id is None or archive_confirmed:
                return True
            if record_duration_ms is None:
                if payload.query_log_notice == "v4":
                    record_diagnostics = diagnostics.snapshot(record_status, record_error_code, record_answer)
                record_duration_ms = max(0, int((time.monotonic() - record_started) * 1000))
            # Keep this body stable across both the initial final write and
            # cancellation cleanup. A lost ACK must never become null/error.
            # An answered v4 question gets its page as it is archived, even
            # when the reader has already gone.
            page_word = share_word(answer_slug) if payload.query_log_notice == "v4" and record_status == "answered" else None
            try:
                ack = await application.state.ops_records.finish(ops_record_id, record_status,
                    record_duration_ms, answer=record_answer, error_code=record_error_code, page_word=page_word,
                    diagnostics=record_diagnostics)
            except Exception:
                ack = None
            archive_confirmed = ack is not None
            if ack:
                record_page = ack.get("share")
            return archive_confirmed

        def capture_answer(result):
            nonlocal record_answer, record_status, record_error_code
            if ops_record_id is not None:
                record_answer = archived_answer(result)
                record_status = result["status"]
                record_error_code = result.get("failure_code")
                release_slot()

        async def release_resources():
            nonlocal resources_released
            if resources_released:
                return
            # Both the iterator and ASGI response call this guard. Claim cleanup
            # before its first await so cancellation cannot release a slot twice.
            resources_released = True
            try:
                try:
                    if generation_task is not None:
                        if not generation_task.done():
                            generation_task.cancel()
                        await asyncio.gather(generation_task, return_exceptions=True)
                finally:
                    if reservation is not None and not quota_finished:
                        # Disconnect cancellation is persistent in Starlette.
                        # Bound protected cleanup; the durable lease is the
                        # crash/network-failure fallback, never a body cache.
                        with anyio.CancelScope(shield=True):
                            try:
                                async with asyncio.timeout(5):
                                    await application.state.quota.finish(reservation, False)
                            except (AdmissionError, TimeoutError):
                                pass
            finally:
                release_slot()
                if ops_record_id is not None and not archive_confirmed and not restricted_attempted:
                    # Once start was attempted, its acknowledgement may have
                    # been lost. An idempotent finish also resolves that case.
                    with anyio.CancelScope(shield=True):
                        try:
                            async with asyncio.timeout(5):
                                await finish_archive()
                        except Exception:
                            pass
                # No identity/background/history enters the record. Enqueue
                # after releasing admission, outside the request's awaits.
                try:
                    if payload.query_log_notice == "v1" and application.state.quota.enabled and application.state.quota.ready:
                        application.state.query_records.enqueue(question=payload.question, created_at=record_created_at,
                            model=record_model, status=record_status, duration_ms=max(0, int((time.monotonic() - record_started) * 1000)))
                except Exception:
                    pass

        if archived:
            try:
                record = application.state.ops_records.prepare(question=payload.question, created_at=record_created_at,
                    model=record_model, principal=principal, conversation_id=payload.conversation_id, intent=payload.intent,
                    notice=payload.query_log_notice, context=payload.context, has_history=bool(payload.history))
                ops_record_id = record["record_id"]
                await application.state.ops_records.start(record)
            except BaseException as exc:
                if not isinstance(exc, asyncio.CancelledError):
                    record_status = "error"
                    record_error_code = "ops_storage_unavailable"
                await release_resources()
                raise

        async def events():
            nonlocal generation_task, record_status, record_answer, record_error_code, answer_slug
            private_used = False
            async def settled_result(result):
                nonlocal quota_finished, record_status, record_answer, record_error_code, restricted_attempted
                # A v4 archive is itself a reader surface. Check cancellation
                # before capturing. Once acknowledged, complete settlement even
                # on disconnect. Failed writes still follow the refund contract.
                restricted = private_used and result["status"] == "answered"
                if restricted:
                    await anyio.lowlevel.checkpoint_if_cancelled()
                if ops_record_id is not None:
                    capture_answer(result)
                    restricted_attempted = restricted
                    # Generation is over; durable storage must not occupy one
                    # of the scarce model/retrieval slots while awaiting ACK.
                    release_slot()
                    with anyio.CancelScope(shield=True):
                        if not await finish_archive() and not (restricted and await finish_archive()):
                            raise AdmissionError("answer_archive_failed", 503)
                        if restricted:
                            quota = await application.state.quota.finish(reservation, True)
                            quota_finished = True
                    # A disconnect may have arrived while the archive ACK was
                    # shielded. Observe it before a synchronous/local quota
                    # implementation can commit without an async checkpoint.
                    await anyio.lowlevel.checkpoint_if_cancelled()
                if not quota_finished:
                    quota = await application.state.quota.finish(reservation, result["status"] == "answered")
                    quota_finished = True
                record_status = result["status"]
                final = {**result, "quota": quota} if quota is not None else result
                # An answer kept under the v4 notice: its page, and what the asking page needs to share it.
                if ops_record_id is not None and payload.query_log_notice == "v4" and result["status"] == "answered":
                    final = {**final, "share": application.state.ops_records.share(ops_record_id, answer_slug, record_page)}
                editions = application.state.index.knowledge.editions_for(final.get("sources", []))
                return {**final, "editions": editions} if editions else final
            try:
                if initial_quota is not None:
                    yield sse("quota", initial_quota) + STREAM_HEARTBEAT
                clarification = attribution_clarification(payload.question, payload.context, payload.history)
                if clarification:
                    yield sse("result", await settled_result(clarification))
                    return
                token = os.getenv("AI_BUILDER_TOKEN", "")
                course = application.state.course if (token and principal and reservation is not None
                    and ops_record_id and payload.query_log_notice == "v4" and payload.paid_course_notice == "v1" and ops_ready()) else None
                answer_index, semantic_index = course or (application.state.index, application.state.semantic)
                message = "正在查找相关材料…" if course else "正在查找相关公开材料…"
                yield sse("progress", {"stage": "retrieving", "message": message}) + STREAM_HEARTBEAT
                diagnostics.stage = "retrieval"
                lookup = application.state.index.factual_lookup(payload.question, payload.context, payload.history, intent=payload.intent)
                if lookup is not None:
                    passages, semantic_candidates = lookup.passages, []
                else:
                    diagnostics.route = "search"
                    diagnostics.course = bool(course)
                    semantic_query = payload.question + "\n" + payload.context
                    if uses_previous_question(payload.question, payload.history):
                        semantic_query += "\n" + payload.history[-1].question
                    # Start the network lookup alongside local retrieval. Readers
                    # can open actual public excerpts without waiting on either AI call.
                    semantic_task = asyncio.create_task(semantic_index.candidates(application.state.provider, token, semantic_query))
                    try:
                        passages = await asyncio.to_thread(application.state.index.retrieve, payload.question, payload.context, payload.history, 12, intent=payload.intent)
                        if passages:
                            yield sse("sources", {"phase": "initial", "provisional": True, "sources": [passage.source for passage in passages[:5]], "candidates": map_candidates(passages)})
                        # The padding sends these now: proxies hold small frames, and without it the
                        # materials found here reached readers only with what follows the semantic
                        # search, seconds later (2026-10-15).
                        yield sse("progress", {"stage": "matching", "message": "正在比对相近的材料…"}) + STREAM_HEARTBEAT
                        while not semantic_task.done():
                            done, _ = await asyncio.wait({semantic_task}, timeout=STREAM_HEARTBEAT_SECONDS)
                            if not done:
                                yield STREAM_HEARTBEAT
                        semantic_candidates = await semantic_task
                    finally:
                        if not semantic_task.done():
                            semantic_task.cancel()
                        await asyncio.gather(semantic_task, return_exceptions=True)
                    if semantic_candidates or course:
                        passages = await asyncio.to_thread(answer_index.retrieve, payload.question, payload.context, payload.history, 12, semantic_candidates, intent=payload.intent)
                diagnostics.retrieved(lookup, passages, semantic_candidates)
                visible = paid_course.public_only(passages)
                yield sse("sources", {"phase": "matched", "provisional": True, "sources": [passage.source for passage in visible[:5]], "candidates": map_candidates(visible)})
                if await request.is_disconnected():
                    return
                if not application.state.index.documents:
                    record_status = "error"
                    record_error_code = "context_unavailable"
                    yield sse("error", {"message": "公开资料暂时无法读取，请稍后再试。", "code": "context_unavailable"})
                    return
                token = os.getenv("AI_BUILDER_TOKEN", "")
                named = application.state.index.participant_entities(
                    application.state.index.retrieval_query(payload.question, payload.history)) if payload.intent == "find" else set()
                if named:
                    people = sorted(application.state.index.entity_label(identity) for identity in named)
                    yield sse("result", await settled_result(guest_reading_result(visible, people)))
                    return
                if lookup is not None and lookup.gap and not partial_fact(passages):
                    reason = "当前一手资料不足以完整回答这个问题。"
                    result = sources_only(passages, reason) if passages else unsupported_result([])
                    result["limitations"] = reason
                    yield sse("result", await settled_result(result))
                    return
                if not token:
                    yield sse("result", await settled_result(sources_only(passages, "当前没有连接 AI 模型；这里展示的是公开资料检索结果。", payload.intent)))
                    return
                if not any(not passage.discovery for passage in passages):
                    result = sources_only(passages, "找到这些节目，可以打开节目或原稿继续阅读。", "find") if passages else unsupported_result(passages)
                    yield sse("result", await settled_result(result))
                    return
                if any(p.evidence.get("timeline") for p in passages):
                    message = "已找到不同时期的原文，正在对照各自讨论的问题…"
                elif any(p.evidence.get("facet") for p in passages):
                    message = "已按你提到的不同条件补查资料，正在筛选原文…"
                elif any(p.evidence.get("fact_subject") for p in passages):
                    message = "已找到对应的官方说明，正在核对适用范围…"
                else:
                    message = "正在挑能回答的原文…"
                yield sse("progress", {"stage": "matching", "message": message}) + STREAM_HEARTBEAT
                try:
                    updates = asyncio.Queue()
                    async def partial(value):
                        if not private_used:
                            await updates.put({"_event": "partial", **value})
                    async def generate():
                        nonlocal passages, private_used
                        try:
                            deadline = time.monotonic() + ANSWER_BUDGET_SECONDS
                            answer_request = payload.model_dump(exclude={"query_log_notice", "paid_course_notice", "conversation_id", "ai_consent_model", "ai_consent_backup"})
                            if lookup is None:
                                diagnostics.stage = "selection"
                                candidates = passages
                                passages = await select_evidence(application.state.provider, token, current_model, answer_request, passages)
                                diagnostics.selection_fallback = passages is candidates
                            diagnostics.selected = len(passages)
                            shown = paid_course.public_only(passages)
                            private_used = len(shown) != len(passages)
                            await updates.put({"_event": "sources", "phase": "matched", "provisional": True,
                                               "sources": [p.source for p in shown[:5]], "candidates": map_candidates(shown)})
                            if not passages:
                                return empty_answer()
                            cards = [] if lookup is not None else answer_index.reasoning_bundle(payload.question, payload.context, payload.history, passages, semantic_candidates)
                            await updates.put({"_event": "approach", **answer_approach(payload.intent, shown, cards)})
                            await updates.put({"stage": "thinking", "message": f"选出{len(passages)}段原文，正在写…"})
                            diagnostics.stage = "generation"
                            return await generate_answer(application.state.provider, token, current_model, {**answer_request, "reasoning_cards": cards}, passages, on_progress=updates.put, on_partial=partial, deadline=deadline)
                        finally:
                            await updates.put(None)
                    generation_task = asyncio.create_task(generate())
                    while True:
                        try:
                            update = await asyncio.wait_for(updates.get(), timeout=STREAM_HEARTBEAT_SECONDS)
                        except TimeoutError:
                            yield STREAM_HEARTBEAT
                            continue
                        if update is None:
                            break
                        event = update.pop("_event", "progress")
                        yield sse(event, update) + (STREAM_HEARTBEAT if event == "partial" else "")
                    answer = await generation_task
                    if passages:
                        diagnostics.stage = "validation"
                    answer_slug = answer.slug
                    if private_used and answer.status != "answered":
                        result = unsupported_result(paid_course.public_only(passages))
                    else:
                        result = assemble_answer(answer, passages)
                        if private_used and paid_course.copied_window(result, passages):
                            raise ProviderFailure("invalid_answer")
                except ProviderFailure as exc:
                    result = sources_only(paid_course.public_only(passages), FAILURES[exc.code], payload.intent)
                    result.update(retryable=True, failure_code=exc.code)
                if not private_used:
                    capture_answer(result)
                if not await request.is_disconnected():
                    yield sse("result", await settled_result(result))
            except asyncio.CancelledError:
                raise
            except AdmissionError as exc:
                if record_answer is None:
                    record_status = "error"
                    record_error_code = exc.code
                yield sse("error", exc.payload())
            except Exception:
                if record_answer is None:
                    record_status = "error"
                    record_error_code = "request_failed"
                # Do not include exception strings: providers may echo input.
                yield sse("error", {"message": "这次处理没有完成，请稍后再试。", "code": "request_failed"})
            finally:
                await release_resources()

        return CleanupStreamingResponse(events(), on_close=release_resources, media_type="text/event-stream", headers={"Cache-Control": "no-store, no-transform", "X-Accel-Buffering": "no"})

    @application.get("/{path:path}")
    async def static(path: str):
        dist = ROOT / "dist"
        target = (dist / path).resolve()
        if not target.is_relative_to(dist.resolve()):
            raise HTTPException(404, "页面不存在。")
        if target.is_file():
            # Vite names built assets by content hash, so only they may be cached for good.
            cache = "public, max-age=31536000, immutable" if path.startswith("assets/") else "no-store"
            return FileResponse(target, headers={"Cache-Control": cache})
        if path.startswith("api/") or path == "health" or Path(path).suffix:
            raise HTTPException(404, "页面不存在。")
        if (dist / "index.html").is_file():
            return FileResponse(dist / "index.html", headers={"Cache-Control": "no-store"})
        raise HTTPException(404, "前端页面尚未构建。")

    return application


app = create_app()


if __name__ == "__main__":
    import uvicorn
    uvicorn.run("server.app:app", host="0.0.0.0", port=int(os.getenv("PORT", "8000")), workers=1, access_log=False)
