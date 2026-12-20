"""Entirely synthetic release, identity, model, and archive. No course files in Git."""
import asyncio
import hashlib
import hmac
import json
from array import array
from types import SimpleNamespace

import httpx
import pytest
from fastapi.testclient import TestClient

from server import paid_course as course, semantic
from server.answers import ProviderFailure, answer_payload, assemble_answer
from server.app import create_app
from server.quota import MemoryQuotaStore
from server.retrieval import ContextIndex
from scripts.prepare_paid_course import prepare
from scripts import deploy_builder, update_context
from test_backend import answer_for, context_pack, events, source_file
from test_quota import enabled, post, get_quota
from test_ops_records import ops, identity, payload


def export():
    text = "下一段是合成示例。" * 32 + "紫杉陶轮的转速如何标定？" + "样片烘干后做好记录。" * 75
    text += "\n蓝砂窑台要如何摆放？" + "另一段合成示例。" * 40
    return dict(version=1, course="ai-builders", lessons=[
        dict(id=11, section=2, title="合成课节", date="2026-11-01", text=text)])


def test_joined_retrieval_opens_only_public_paths_for_lesson_windows(context_pack):
    source_file(context_pack, "corpus/course-lessons", "materials.md", {
        "id": "lesson-public", "title": "紫杉陶轮的成本", "source_type": "course-lesson",
        "source_url": "https://example.org/public", "source_family": "public", "author": "Yuzheng Sun",
        "content_origin": "yuzheng-published-text", "evidence_role": "published-source",
        "yuzheng_stance_weight": "direct", "rights_scope": "publisher-authorized-course-text",
        "text_access": "public", "source_visibility": "members-only",
        "license": "LicenseRef-Lizheng-Reference-Use-1.0",
    }, "开场。" * 300 + "紫杉陶轮的成本要如何衡量？" + "结束。" * 200)
    ix = ContextIndex(context_pack)
    ix.load()
    joined, _ = course.attach(ix, None, export())
    for intent in ("understand", "apply", "find"):
        rows = joined.retrieve("紫杉陶轮的成本和转速", intent=intent, limit=12)
        public = next(p for p in rows if p.source["url"] == "https://example.org/public")
        paid = next(p for p in rows if course.is_paid(p))
        assert "紫杉陶轮的成本" in public.source["excerpt"]
        assert len(public.source["excerpt"]) <= 500 and len(paid.source["excerpt"]) <= 180
        assert joined.store.at_path(paid.evidence["source_path"]) == []
        assert joined.store.at_path(public.evidence["source_path"]) == ix.store.at_path(public.evidence["source_path"])


def test_dynamic_projection_changes_with_query_and_preserves_public(context_pack):
    ix = ContextIndex(context_pack)
    ix.load()
    old = ix.retrieve("职业选择")
    joined, _ = course.attach(ix, None, export())
    for query in ("紫杉陶轮", "蓝砂窑台"):
        passages = joined.retrieve(query, intent="apply")
        p = next(p for p in passages if course.is_paid(p))
        assert len([x for x in passages if course.is_paid(x)]) == 1
        assert p.source["url"] == "https://www.superlinear.academy/c/ai/sections/2/lessons/11"
        assert query in p.source["excerpt"] and 0 < len(p.source["excerpt"]) <= 180
        assert p.source["excerpt"].strip("…") in p.evidence["excerpt"]
        assert len(p.evidence["excerpt"]) <= 900
        assert "public_copy_url" not in p.source and "source_path" not in p.source
        system, user = answer_payload("deepseek-v4-flash", {}, [p])["messages"]
        assert "付费教材" in system["content"] and "不能独立作为立正立场" in user["content"]
        assert "https://" not in user["content"] and "private/" not in user["content"]
        assert not any(map(course.is_paid, ix.retrieve(query)))
    assert ix.retrieve("职业选择") == old
    assert len(ix.briefs) < len(joined.briefs)
    assert joined.store.meta("count") == len(joined.briefs)
    assert course.copied_window(assemble_answer(answer_for(p.source["id"], p.evidence["excerpt"]), [p]), [p])


@pytest.mark.parametrize("bad", [{"url": "http://invalid.test"}, {"id": True}, {"date": "unknown"},
                                  {"text": "x"}, {"text": "https://invalid.test/" + "用" * 1200}])
def test_bad_course_rejected(tmp_path, bad):
    src = tmp_path / "synthetic.json"
    data = export()
    data["lessons"][0].update(bad)
    src.write_text(json.dumps(data))
    with pytest.raises(ValueError):
        prepare(src)


def test_pack_outside_git_only(tmp_path):
    src = tmp_path / "synthetic.json"
    src.write_text(json.dumps(export()))
    assert not prepare(src)["written_locally"]
    out = tmp_path / "untracked"
    assert prepare(src, out)["written_locally"]
    manifest = json.loads(next(out.glob("courses/*/manifest.json")).read_bytes())
    assert manifest["parts"] == [manifest["revision"]]
    (tmp_path / ".git").mkdir()
    with pytest.raises(ValueError):
        prepare(src, tmp_path / "blocked")


def test_joint_semantics_do_not_change_public_vectors(context_pack):
    ix = ContextIndex(context_pack)
    ix.load()
    q = array("f", [1.0] + [0.0] * 255)
    sem = semantic.SemanticIndex(context_pack, ix.documents)
    sem.ready = True
    sem.document_indexes, sem.segment_indexes = array("I", [0]), array("I", [0])
    sem.vectors = array("f", reversed(q))
    data = export()
    docs = list(course.documents(data, ix.search_module.Document))
    data["embeddings"] = dict(model=semantic.EMBEDDING_MODEL, dimensions=256, rows=[
        dict(sha256=semantic.sha256(text.encode()), values=list(q)) for _, _, text in course.inputs(docs)])
    data["embeddings"] = course.encode_vectors(docs, data["embeddings"])
    joined, merged = course.attach(ix, sem, data)
    candidates = merged._rank(q)
    assert candidates and all(row["docindex"] >= len(ix.briefs) for row in candidates)
    assert len(sem.vectors) == 256 and sem._rank(q) == []
    assert any(map(course.is_paid, joined.retrieve("超现实雕塑", semantic_candidates=candidates, intent="apply")))
    data["embeddings"]["rows"][0]["sha256"] = "0" * 64
    with pytest.raises(ValueError):
        course.attach(ix, sem, data)


def test_signed_multipart_read_no_credentials_in_url_or_body():
    secret = "synthetic" * 8
    data = json.dumps(export()).encode() + b" " * course.PART
    manifest, parts = course.partition(data)
    broken = False

    def serve(request):
        assert str(request.url) == course.ENDPOINT
        version, expiry, proof = request.headers["x-ask-course-proof"].split(".")
        msg = f"ask-course:v1:{expiry}:{hashlib.sha256(request.content).hexdigest()}"
        assert version == "v1" and proof == hmac.new(secret.encode(), msg.encode(), hashlib.sha256).hexdigest()
        if request.content == b"manifest":
            return httpx.Response(200, json=manifest)
        revision, n = request.content.decode().split("/")
        assert revision == manifest["revision"]
        return httpx.Response(200, content=b"bad" if broken else parts[int(n)])

    async def run():
        nonlocal broken
        async with httpx.AsyncClient(transport=httpx.MockTransport(serve)) as client:
            assert await course.fetch(client, secret) == export()
            broken = True
            with pytest.raises(ValueError):
                await course.fetch(client, secret)

    asyncio.run(run())


def test_release_requires_ops_and_quota():
    with pytest.raises(deploy_builder.DeploymentError):
        deploy_builder.build_review(enable_paid_course=True)
    flags = dict(enable_ops=True, enable_quota=True, enable_query_log=True)
    assert "ASK_PAID_COURSE_ENABLED" not in deploy_builder.build_review(**flags)["payload"]["env_vars"]
    assert deploy_builder.build_review(**flags, enable_paid_course=True)["payload"]["env_vars"]["ASK_PAID_COURSE_ENABLED"] == "true"
    settings = dict(model="m", enable_paid_course=True, **flags)
    meta = dict(model="m", query_logging=dict(enabled=True), ops_logging=dict(enabled=True))
    assert not update_context.same_settings(meta, settings)
    assert update_context.same_settings({**meta, "paid_course_ready": True}, settings)


@pytest.mark.parametrize("mode", ["answer", "model_error", "copy", "clarify", "archive_error", "legacy", "unavailable"])
def test_course_egress_and_quota(context_pack, enabled, ops, monkeypatch, mode):
    stored, generated = [], []

    def transport(req):
        record = json.loads(req.content)
        stored.append(record)
        if mode == "archive_error" and record["event"] == "finish":
            return httpx.Response(503)
        return httpx.Response(200, json={"ok": True})

    async def select(client, token, model, request, passages):
        return passages

    async def generate(client, token, model, request, passages, **kwargs):
        assert "paid_course_notice" not in request
        paid = next((p for p in passages if course.is_paid(p)), None)
        generated.append(bool(paid))
        if not paid:
            return answer_for(passages[0].source["id"])
        await kwargs["on_partial"]({"text": "NEVER_SEND_THIS_DRAFT"})
        if mode == "model_error":
            raise ProviderFailure("invalid_answer")
        if mode == "copy":
            return answer_for(paid.source["id"], paid.evidence["excerpt"])
        if mode == "clarify":
            return answer_for(paid.source["id"]).model_copy(update={"status": "clarify", "summary": "NEVER_SEND_THIS_DRAFT"})
        return answer_for(paid.source["id"], "先校正转速，再用同一份样片做对照。")

    monkeypatch.setattr("server.app.select_evidence", select)
    monkeypatch.setattr("server.app.generate_answer", generate)
    app = create_app(context_pack, quota_store=MemoryQuotaStore(), query_record_transport=httpx.MockTransport(transport),
                     provider_transport=httpx.MockTransport(lambda req: httpx.Response(503)))
    with TestClient(app) as client:
        app.state.course_enabled = True
        if mode != "unavailable":
            app.state.course = course.attach(app.state.index, app.state.semantic, export())
        assert client.get("/api/meta").json()["paid_course_ready"] == (mode != "unavailable")
        assert "合成课节" not in client.get("/api/search", params={"q": "紫杉陶轮"}).text
        assert "合成课节" not in client.get("/api/answer-map").text
        args = payload(question="紫杉陶轮的转速与职业选择", query_log_notice="v4")
        if mode != "legacy":
            args["paid_course_notice"] = "v1"
        assert client.post("/api/ask", json=args).status_code in (401, 403)
        response = post(client, args, **identity())
        emitted = events(response)
        assert generated == [mode not in ("legacy", "unavailable")]
        assert "NEVER_SEND_THIS_DRAFT" not in response.text + json.dumps(stored)
        assert "合成课节" not in json.dumps(emitted[:-1], ensure_ascii=False)
        final = emitted[-1][1]
        if mode == "answer":
            source = final["sources"][0]
            assert source["text_access"] == "excerpt-only" and 0 < len(source["excerpt"]) <= 180
            assert source == stored[-1]["answer"]["sources"][0]
            assert "private/" not in response.text and final["quota"]["remaining"] == 2
            for _ in range(2):
                assert events(post(client, args, **identity()))[-1][1]["status"] == "answered"
            assert post(client, args, **identity()).status_code == 429 and len(generated) == 3
        elif mode in ("legacy", "unavailable"):
            assert "合成课节" not in response.text and "合成课节" not in json.dumps(stored, ensure_ascii=False)
        else:
            assert "合成课节" not in response.text
            assert get_quota(client).json()["remaining"] == 3
            if mode == "archive_error":
                assert final["code"] == "answer_archive_failed"
            else:
                assert final["status"] in ("unsupported", "sources-only")
                assert "合成课节" not in json.dumps(stored, ensure_ascii=False)


def test_private_embedding_plan_is_offline_and_resume_is_hash_bound(tmp_path, monkeypatch):
    from scripts import embed_paid_course as embed
    src, cache = tmp_path / "src.json", tmp_path / "course-vectors"
    src.write_text(json.dumps(export()))
    keys, known, missing, review, digest = embed.plan(src, cache)
    assert keys and len(missing) == len(keys) and not known and not cache.exists()
    assert review["requests"] == 1 and len(digest) == 64
    async def forbidden(*args, **kwargs):
        pytest.fail("dry run must be offline")
    monkeypatch.setattr(semantic, "request_embeddings", forbidden)
    asyncio.run(embed.main(SimpleNamespace(source=src, directory=tmp_path, execute=False)))
    with pytest.raises(ValueError):
        asyncio.run(embed.main(SimpleNamespace(source=src, directory=tmp_path, execute=True, approved_sha="wrong")))
    monkeypatch.undo()

    def reply(req):
        body = json.loads(req.content)
        assert body["input"] == list(missing.values()) and body["dimensions"] == 256
        return httpx.Response(200, json=dict(model=semantic.EMBEDDING_MODEL, data=[
            dict(index=i, embedding=[1.] + [0.] * 255) for i in range(len(missing))]))

    async def run():
        async with httpx.AsyncClient(transport=httpx.MockTransport(reply)) as client:
            await embed.fill(client, "synthetic", cache, missing, known)
    asyncio.run(run())
    assert not embed.plan(src, cache)[2]
    sidecar = tmp_path / "private.json"
    sidecar.write_text(json.dumps(dict(model=semantic.EMBEDDING_MODEL, dimensions=256, rows=[known[k] for k in keys])))
    assert prepare(src, embeddings=sidecar)["semantic"] is True


@pytest.mark.parametrize("path", ["private-context/body", "course.json", "data/course-vectors/sidecar.json",
                                  "courses/bogus/0.bin", "courses/bogus/manifest.json"])
def test_public_manifest_does_not_admit_private_artifacts(tmp_path, path):
    from scripts.sync_context import public_file
    target = tmp_path / path
    target.parent.mkdir(parents=True, exist_ok=True)
    target.write_text("synthetic")
    with pytest.raises(ValueError, match="Private course"):
        public_file(tmp_path, path)


def test_private_reader_leaves_before_final(context_pack, enabled, ops, monkeypatch):
    checks, stored = [], []

    async def select(client, token, model, request, passages):
        return passages

    async def generate(client, token, model, request, passages, **kwargs):
        return answer_for(next(p.source["id"] for p in passages if course.is_paid(p)))

    async def gone(self):
        checks.append(1)
        return len(checks) > 1

    def transport(req):
        stored.append(json.loads(req.content))
        return httpx.Response(200, json={"ok": True})

    monkeypatch.setattr("starlette.requests.Request.is_disconnected", gone)
    monkeypatch.setattr("server.app.select_evidence", select)
    monkeypatch.setattr("server.app.generate_answer", generate)
    app = create_app(context_pack, quota_store=MemoryQuotaStore(), query_record_transport=httpx.MockTransport(transport))
    with TestClient(app) as client:
        app.state.course = course.attach(app.state.index, app.state.semantic, export())
        response = post(client, payload(question="紫杉陶轮", query_log_notice="v4", paid_course_notice="v1"), **identity())
        assert len(checks) == 2 and "event: result" not in response.text and "合成课节" not in response.text
        assert stored[-1]["answer"] is None and stored[-1]["status"] == "cancelled"
        assert get_quota(client).json()["remaining"] == 3


@pytest.mark.evidence_selection
def test_real_selector_generation_and_archive_using_synthetic_transport(context_pack, enabled, ops, monkeypatch):
    stages, saved = [], []

    async def load(ix, sem, token):
        return course.attach(ix, sem, export())

    def fake_model(req):
        body = json.loads(req.content)
        prompt = body["messages"][0]["content"]
        user = json.loads(body["messages"][1]["content"])
        sources = user["sources"]
        assert "paid_course_notice" not in user and "conversation_id" not in user
        lesson = next(s for s in sources if s["source_type"] == "course-lesson")
        assert "紫杉陶轮" in lesson["excerpt"] and len(lesson["excerpt"]) <= 900
        assert "private/" not in str(user) and "https://" not in str(lesson)
        if "只能选给出的编号" in prompt:
            stages.append("rank")
            return httpx.Response(200, json={"choices": [{"message": {"content": json.dumps({"source_ids": [lesson["id"]]})}}]})
        assert "付费教材" in prompt and len(sources) == 1
        stages.append("answer")
        result = answer_for(lesson["id"], "先标定转速，再比较样片。")
        result.summary = "先标定转速。"
        result.limitations = ""
        line = json.dumps({"choices": [{"delta": {"content": result.model_dump_json(), "reasoning_content": "never send"}, "finish_reason": "stop"}]})
        return httpx.Response(200, text="data: " + line + "\n\ndata: [DONE]\n\n", headers={"Content-Type": "text/event-stream"})

    def archive(req):
        saved.append(json.loads(req.content))
        return httpx.Response(200, json={"ok": True})

    monkeypatch.setattr(course, "load", load)
    monkeypatch.setenv("ASK_PAID_COURSE_ENABLED", "true")
    monkeypatch.setenv("AI_MODEL", "deepseek-v4-flash")
    app = create_app(context_pack, quota_store=MemoryQuotaStore(), provider_transport=httpx.MockTransport(fake_model),
                     query_record_transport=httpx.MockTransport(archive))
    with TestClient(app) as client:
        assert client.get("/api/meta").json()["paid_course_ready"] is True
        response = post(client, payload(question="紫杉陶轮的转速", query_log_notice="v4", paid_course_notice="v1"), **identity())
        result = events(response)[-1][1]
        assert stages == ["rank", "answer"] and result["status"] == "answered"
        assert result["sources"][0]["text_access"] == "excerpt-only"
        assert "event: partial" not in response.text and "never send" not in response.text
        assert saved[-1]["answer"]["sources"] == result["sources"]
        assert result["sections"][0]["source_ids"] == [result["sources"][0]["id"]]
        assert "diagnostics" not in response.text
        diag = saved[-1]["diagnostics"]
        assert diag["course"] is True and diag["course_candidates"] == 1
        assert diag["selected"] == diag["cited"] == diag["course_cited"] == 1
        assert not diag["selection_fallback"] and diag["outcome"] == "answered"


def test_existing_public_lesson_allowed_in_provisional_sources(context_pack, enabled, ops, monkeypatch):
    """Classify by text_access. Public and restricted rows share the same source_type."""
    source_file(context_pack, "corpus/course-lessons", "public.md", {
        "id": "public-lesson", "title": "紫杉陶轮原理", "source_type": "course-lesson",
        "source_url": "https://example.org/synthetic", "source_family": "public", "author": "Yuzheng Sun",
        "content_origin": "yuzheng-published-text", "evidence_role": "published-source",
        "yuzheng_stance_weight": "direct", "rights_scope": "publisher-authorized-course-text",
        "text_access": "public", "source_visibility": "members-only",
        "license": "LicenseRef-Lizheng-Reference-Use-1.0",
    }, "紫杉陶轮的转速与成本。" * 80)
    async def select(client, token, model, request, passages):
        assert any(course.is_paid(p) for p in passages)
        return [p for p in passages if p.source["url"] == "https://example.org/synthetic"]
    async def generate(client, token, model, request, passages, **kwargs):
        return answer_for(passages[0].source["id"])
    monkeypatch.setattr("server.app.select_evidence", select)
    monkeypatch.setattr("server.app.generate_answer", generate)
    app = create_app(context_pack, quota_store=MemoryQuotaStore(),
                     provider_transport=httpx.MockTransport(lambda req: httpx.Response(503)),
                     query_record_transport=httpx.MockTransport(lambda req: httpx.Response(200, json={"ok": True})))
    with TestClient(app) as client:
        app.state.course = course.attach(app.state.index, app.state.semantic, export())
        result = events(post(client, payload(question="紫杉陶轮的转速", query_log_notice="v4",
                                             paid_course_notice="v1"), **identity()))
    assert result[-1][1]["status"] == "answered"
    sources = [s for event, value in result[:-1] if event == "sources" for s in value["sources"]]
    assert any(s["source_type"] == "course-lesson" and s.get("text_access") == "public" for s in sources)
    assert not any(s.get("text_access") == "excerpt-only" for s in sources)
    assert "合成课节" not in json.dumps(result, ensure_ascii=False)
