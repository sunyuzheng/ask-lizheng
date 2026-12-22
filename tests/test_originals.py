"""Lizheng's own words on a question (server/originals.py), on the pinned public context."""
import re
from pathlib import Path

import pytest
from fastapi.testclient import TestClient

from server import app as service
from server.app import create_app
from server.originals import AI_HELPED, HIS_WORDS, his_words, originals, question_terms
from server.retrieval import ContextIndex

ROOT = Path(__file__).resolve().parents[1]
TOPICS = ["良质", "做自媒体", "跳槽", "赚钱", "内耗", "和老板关系不好怎么办", "要不要辞职创业", "怎么发现自己的天赋"]


@pytest.fixture(scope="module")
def index():
    loaded = ContextIndex(ROOT / "data/context", require_lock=True)
    loaded.load()
    return loaded


@pytest.fixture(scope="module")
def semantic(index):
    return index.semantic_index()


def test_only_his_own_words_reach_a_reader(index, semantic, monkeypatch):
    from server import originals as module
    shown, card = [], module.card
    monkeypatch.setattr(module, "card", lambda doc, excerpt, stamp: (shown.append((doc, excerpt)), card(doc, excerpt, stamp))[1])
    for topic in TOPICS:
        assert originals(index, semantic, topic), topic
    plain = lambda text: re.sub(r"[\W_]+", "", re.sub(r"\[?\d\d:\d\d:\d\d\]?", "", re.sub(r"\]\(https?://[^)]*\)", "", text)))
    for doc, excerpt in shown:
        assert doc.data_layer == "raw" and doc.content_origin in HIS_WORDS and not AI_HELPED.search(doc.generation_method)
        # A voice match alone put guests' lines under his name in conversations.
        assert doc.speaker_status in ("", "reviewed-source-attribution")
        # Every stretch shown is in the original, letter for letter (less the note about the copy).
        original = plain("\n\n".join(block for block in doc.text.split("\n\n") if "会员课程" not in block and "原始空间" not in block))
        for part in excerpt.strip("…").split("……"):
            assert plain(part)[:60] in original, doc.title


def test_what_an_ai_helped_write_or_a_voice_match_named_is_not_his(index):
    rows = [index.documents[i] for i, row in enumerate(index.briefs) if row.data_layer == "raw"]
    helped = [doc for doc in rows if doc.generation_method == "author-disclosed-ai-assistance"]
    matched = [doc for doc in rows if getattr(doc, "speaker_status", "") == "audio-voice-match"]
    assert helped and matched and not any(map(his_words, helped + matched))


def test_a_topic_finds_where_he_talks_about_it(index, semantic):
    titles = lambda question: " ".join(row["title"] for row in originals(index, semantic, question))
    assert "良质与 AI" in titles("什么是良质")
    assert "跳槽，别只盯着你具体做什么" in titles("跳槽")
    # Found by what the words are about: neither talk is titled with them.
    assert "不自律" in titles("自律") or "向自律求效率" in titles("自律")
    assert "fake work" in titles("和老板关系不好怎么办") or "表演式工作" in titles("和老板关系不好怎么办")


def test_captions_no_one_corrected_come_after_the_rest(index, semantic):
    from server.originals import UNCORRECTED
    raw = [len(UNCORRECTED.findall(row["excerpt"])) > len(row["excerpt"]) * .03 for row in originals(index, semantic, "跳槽")]
    assert raw and not raw[0]


def test_words_across_an_edge_are_not_searched(index):
    assert question_terms(index, "如何发现自己的天赋") == ["发现", "天赋"]
    assert question_terms(index, "读书有用吗") == ["读书"]


def test_it_works_without_the_vectors_and_with_nothing_to_find(index, semantic):
    assert "良质与 AI" in " ".join(row["title"] for row in originals(index, None, "什么是良质"))
    assert originals(index, semantic, "？？") == []
    assert originals(index, semantic, "zzqxv") == []


def test_no_model_is_asked_and_nothing_is_kept(monkeypatch):
    monkeypatch.setenv("AI_BUILDER_TOKEN", "test-only")
    def refuse(request):
        raise AssertionError("originals must not call out")
    import httpx
    with TestClient(create_app(provider_transport=httpx.MockTransport(refuse))) as client:
        monkeypatch.setattr(client.app.state.query_records, "start", refuse, raising=False)
        monkeypatch.setattr(client.app.state.ops_records, "start", refuse, raising=False)
        reply = client.post("/api/originals", json={"question": "什么是良质"})
        assert reply.status_code == 200 and reply.headers["cache-control"] == "no-store"
        rows = reply.json()["originals"]
        assert rows and set(rows[0]) == {"title", "date", "source_type", "url", "timecode", "excerpt", "whole"}
        assert client.post("/api/originals", json={"question": "长" * 301}).status_code == 422
        assert client.post("/api/originals", json={"question": "良质", "history": []}).status_code == 422
        assert client.get("/api/originals?question=良质").status_code in (404, 405)
