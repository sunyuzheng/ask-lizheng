"""An optional in-memory projection for admitted answers only. Never build it in data/."""
from __future__ import annotations

import asyncio
import base64
import copy
import hashlib
import heapq
import hmac
import json
import math
import re
import sys
import time
from array import array
from datetime import date
from itertools import islice

import httpx

from . import semantic, store
from .admission import COURSE_READ_PURPOSE, derived_secret
from .retrieval import Brief, DocumentView, FLAG_PAID, Passage, brief, searchable

ENDPOINT = "https://www.lizheng.ai/api/ask-lizheng-course"
PART = 2 * 1024 * 1024
MAX = 16 * PART
AUTHOR = "AI Builders 课程团队"
UNSAFE = re.compile(r"//|(?:https?|file):|www\.|/Users/|[\w.+-]+@[\w.-]+\.[a-z]{2,}|[a-z0-9_-]{48,}", re.I)


def checked(condition):
    if not condition:
        raise ValueError("invalid course pack")


def windows(text):
    """Cover the whole lesson, favouring paragraph boundaries with some overlap."""
    start = 0
    while start < len(text):
        end = min(start + 900, len(text))
        if end < len(text):
            boundary = text.rfind("\n", start + 600, end)
            if boundary > 0:
                end = boundary + 1
        yield text[start:end].strip()
        if end == len(text):
            break
        start = end - 96


def documents(pack, document_class):
    checked(type(pack) is dict and set(pack) in ({"version", "course", "lessons"},
                                                {"version", "course", "lessons", "embeddings"}))
    checked(type(pack["version"]) is int and pack["version"] == 1 and pack["course"] == "ai-builders")
    rows = pack["lessons"]
    checked(type(rows) is list and 1 <= len(rows) <= 500)
    seen = set()
    for row in rows:
        checked(type(row) is dict and set(row) == {"id", "section", "title", "date", "text"})
        lesson, section = row["id"], row["section"]
        checked(all(type(i) is int and 0 < i < 10**12 for i in (lesson, section)) and lesson not in seen)
        seen.add(lesson)
        title, text = row["title"], row["text"]
        checked(isinstance(title, str) and 0 < len(title.strip()) <= 210 and "\n" not in title)
        # The model may see one 900-character window, never a whole short lesson.
        checked(isinstance(text, str) and 900 < len(text.strip()) <= 250000)
        checked(not UNSAFE.search(title) and not UNSAFE.search(text))
        checked(date.fromisoformat(row["date"]).isoformat() == row["date"])
        url = f"https://www.superlinear.academy/c/ai/sections/{section}/lessons/{lesson}"
        key = f"lesson-{lesson}"
        for n, window in enumerate(windows(text)):
            if not window:
                continue
            yield document_class(
                id=f"{key}-{n}", source_id=key, section="", title="AI Builders · " + title,
                source_type="course-lesson", source_url=url, source_family=url, published_at=row["date"],
                path=f"private/{key}/{n}", text=window, author=AUTHOR, publisher=AUTHOR,
                source_visibility="members-only", text_access="excerpt-only", membership_platform="circle",
                license="private", rights_scope="paid-course", content_origin="course-team",
                evidence_role="published-source", yuzheng_stance_weight="not-evidence", data_layer="raw")


def is_paid(passage):
    return passage.source.get("text_access") == "excerpt-only"


def public_only(passages):
    return [p for p in passages if not is_paid(p)]


def passage(doc, index, sid, terms, weights):
    # Bind the reader's quotation to the very same window used for generation.
    text = re.sub(r"\s+", " ", doc.text).strip()
    lowered = text.lower()
    starts = {0, max(0, len(text) - 178)}
    starts.update(m.end() for m in re.finditer(r"[。！？.!?]\s*", text))
    for term in terms:
        pos = lowered.find(term)
        if pos >= 0:
            starts.add(max(0, pos - 58))

    def score(start):
        part = lowered[start:start + 178]
        return sum(weights.get(t, 1) for t in terms if t in part), len(part), -start

    start = max(starts, key=score)
    end = start + 178
    shown = ("…" if start else "") + text[start:end] + ("…" if end < len(text) else "")
    source = dict(id=sid, title=doc.title, url=doc.source_url, date=doc.published_at, author=AUTHOR,
                  source_type="course-lesson", source_visibility="members-only", membership_platform="circle",
                  text_access="excerpt-only", excerpt=shown, evidence_role="published-source",
                  reason="查看本节教材中的完整讲解。")
    evidence = {**source, "excerpt": text, "docindex": index, "source_path": doc.path,
                "source_family": doc.source_url, "document_id": doc.id, "data_layer": "raw",
                "content_origin": "course-team", "yuzheng_stance_weight": "not-evidence"}
    return Passage(source, evidence, False)


class JoinedStore:
    """Lookup public IDs as before. Private IDs exist only in this per-service view."""
    def __init__(self, public, course):
        self.public, self.course = public, course
        self.offset = public.meta("count")

    def meta(self, key, default=None):
        if key in {"count", "total_length"}:
            return self.public.meta(key) + self.course.meta(key)
        return self.public.meta(key, default)

    def postings(self, term):
        ids, counts, titles = self.public.postings(term)
        other, freq, names = self.course.postings(term)
        return ([*ids, *(self.offset + i for i in other)], [*counts, *freq],
                [*titles, *(self.offset + i for i in names)])

    def fields(self, i):
        return self.public.fields(i) if i < self.offset else self.course.fields(i - self.offset)

    def all_fields(self):
        yield from self.public.all_fields()
        yield from self.course.all_fields()

    def find(self, path, document_id):
        i = self.course.find(path, document_id)
        return self.public.find(path, document_id) if i is None else self.offset + i

    def at_path(self, path):
        # Only public release paths may be expanded into a contiguous lesson quotation.
        return self.public.at_path(path)

    def source_fields(self, source_id):
        return self.public.source_fields(source_id)

    def first_with_source(self, source_id):
        return self.public.first_with_source(source_id)


def inputs(docs):
    for i, doc in enumerate(docs):
        for segment, text in enumerate(semantic.embedding_inputs(doc)):
            yield i, segment, text


def encode_vectors(docs, sidecar):
    """Pack tightly so parsing a release never materializes hundreds of thousands of JSON floats."""
    checked(type(sidecar) is dict and set(sidecar) == {"model", "dimensions", "rows"})
    checked(sidecar["model"] == semantic.EMBEDDING_MODEL and sidecar["dimensions"] == semantic.DIMENSIONS)
    rows = []
    for (_, _, text), row in zip(inputs(docs), sidecar["rows"], strict=True):
        checked(set(row) == {"sha256", "values"} and row["sha256"] == semantic.sha256(text.encode()))
        vector = semantic.normalized_vector(row["values"])
        if sys.byteorder != "little":
            vector.byteswap()
        rows.append(dict(sha256=row["sha256"], f32le=base64.b64encode(vector.tobytes()).decode("ascii")))
    return {**sidecar, "rows": rows}


class MergedSemantic(semantic.SemanticIndex):
    """One query vector, two immutable shards. Never copy the public vector buffer."""
    def __init__(self, public, vectors, ids, segments):
        self.public = public
        self.vectors, self.document_indexes, self.segment_indexes = vectors, ids, segments
        self.ready = True

    def _rank(self, query):
        rows = heapq.merge(self.public._rank(query), super()._rank(query),
                           key=lambda r: r["score"], reverse=True)
        return list(islice(rows, semantic.CANDIDATE_LIMIT))


def combined_semantic(public, docs, offset, embeddings):
    checked(type(embeddings) is dict and set(embeddings) == {"model", "dimensions", "rows"})
    checked(embeddings["model"] == semantic.EMBEDDING_MODEL and embeddings["dimensions"] == semantic.DIMENSIONS)
    rows = embeddings["rows"]
    checked(type(rows) is list)
    vectors, ids, segments = array("f"), array("I"), array("I")
    for (i, segment, text), row in zip(inputs(docs), rows, strict=True):
        checked(type(row) is dict and set(row) == {"sha256", "f32le"} and row["sha256"] == semantic.sha256(text.encode()))
        vector = array("f", base64.b64decode(row["f32le"], validate=True))
        if sys.byteorder != "little":
            vector.byteswap()
        checked(len(vector) == semantic.DIMENSIONS and math.isclose(sum(x*x for x in vector), 1, rel_tol=1e-4))
        vectors.extend(vector)
        ids.append(offset + i)
        segments.append(segment)
    if not public.ready:
        return public
    return MergedSemantic(public, vectors, ids, segments)


def attach(public, public_semantic, pack):
    docs = list(documents(pack, public.search_module.Document))
    checked(0 < len(docs) <= 5000)
    course = store.build(None, ((vars(d), brief(d), *searchable(d)) for d in docs), {})
    result = copy.copy(public)
    result.store = JoinedStore(public.store, course)
    result.documents = DocumentView(result.store, public.search_module.Document)
    result.briefs = public.briefs + [Brief(*row[:6], tuple(row[6]), *row[7:11], row[11] | FLAG_PAID, row[12])
                                     for row in course.briefs()]
    result.average_length = result.store.meta("total_length") / len(result.briefs)
    vectors = combined_semantic(public_semantic, docs, len(public.briefs), pack["embeddings"]) if "embeddings" in pack else public_semantic
    return result, vectors


def partition(raw):
    checked(0 < len(raw) <= MAX)
    parts = [raw[i:i + PART] for i in range(0, len(raw), PART)]
    manifest = dict(version=1, revision=semantic.sha256(raw), bytes=len(raw), parts=list(map(semantic.sha256, parts)))
    return manifest, parts


async def fetch(client, secret):
    async def read(key, limit):
        expiry = int(time.time()) + 45
        body = key.encode("ascii")
        message = f"ask-course:v1:{expiry}:{semantic.sha256(body)}"
        proof = hmac.new(secret.encode(), message.encode(), hashlib.sha256).hexdigest()
        headers = {"x-ask-course-proof": f"v1.{expiry}.{proof}", "Content-Type": "application/octet-stream",
                   "Accept-Encoding": "identity"}
        async with client.stream("POST", ENDPOINT, content=body, headers=headers, follow_redirects=False) as response:
            checked(response.status_code == 200 and response.headers.get("content-encoding", "identity") == "identity")
            value = bytearray()
            async for block in response.aiter_bytes():
                checked(len(value) + len(block) <= limit)
                value.extend(block)
            return bytes(value)

    manifest = json.loads(await read("manifest", 4096))
    checked(type(manifest) is dict and set(manifest) == {"version", "revision", "bytes", "parts"})
    revision, size, parts = manifest["revision"], manifest["bytes"], manifest["parts"]
    checked(manifest["version"] == 1 and re.fullmatch("[0-9a-f]{64}", revision))
    checked(type(size) is int and 0 < size <= MAX and type(parts) is list and len(parts) == (size + PART - 1) // PART)
    raw = bytearray()
    for n, digest in enumerate(parts):
        block = await read(f"{revision}/{n}", PART)
        checked(len(block) == min(PART, size - len(raw)) and semantic.sha256(block) == digest)
        raw.extend(block)
    checked(len(raw) == size and semantic.sha256(raw) == revision)
    return json.loads(raw)


async def load(public, public_semantic, token):
    try:
        secret = derived_secret(token, COURSE_READ_PURPOSE)
        async with asyncio.timeout(25), httpx.AsyncClient(timeout=10, trust_env=False) as client:
            pack = await fetch(client, secret)
        return await asyncio.to_thread(attach, public, public_semantic, pack)
    except Exception:
        # No remote responses, lesson text, signed headers or paths in error logs.
        return None


def copied_window(result, passages):
    """Reject long verbatim output, excluding the server-rendered source quotations."""
    def compact(value):
        return re.sub(r"[\W_]", "", value).casefold()

    def blocks(value):
        return {value[i:i + 120] for i in range(len(value) - 119)}

    fields = [result.get("summary", ""), result.get("limitations", ""), *result.get("followups", []),
              *result.get("clarifying_questions", []), *(s.get("reason", "") for s in result.get("sources", []))]
    for section in result.get("sections", []):
        fields.extend([section["heading"], section["body"]])
    answer = blocks(compact("".join(fields)))
    return bool(answer) and any(not answer.isdisjoint(blocks(compact(p.evidence["excerpt"])))
                                for p in passages if is_paid(p))
