"""From original words to server-owned references, with no provider calls."""
from pathlib import Path
import json
import os
import pytest
from fastapi.testclient import TestClient

from server.answer_contract import model_evidence
from server.app import create_app
from server.knowledge import arrange, count_hint, decision_facets, Knowledge, lesson_window
from server.retrieval import ContextIndex, Passage, is_yuzheng_basis
from test_backend import context_pack, events, source_file


@pytest.fixture(scope="module")
def pinned():
    path = Path(os.environ.get("ASK_TEST_CONTEXT_ROOT", Path(__file__).resolve().parents[1] / "data/context"))
    ix = ContextIndex(path, require_lock=True)
    ix.load()
    return ix


def test_title_count_requires_the_same_noun_and_magnitude():
    hint = count_hint("怎样管几百个 AI 任务")
    assert hint.search("同时管400多个AI任务")
    assert not hint.search("用4000个AI任务")
    assert not hint.search("总共有400个AI账号")
    assert not count_hint("几百")


def test_approximate_work_search_and_ordinary_control(pinned):
    for q in ("一个人怎么同时管几百个 AI 任务？", "立正在哪一期讲过怎么同时管理几百个 AI 任务？"):
        first = pinned.retrieve(q, intent="find", limit=8)[0]
        assert "iWWtmsKmGgM" in first.source["url"]
        assert "400多个AI任务" in first.source["title"] and "怎么" in first.source["title"]
        assert not is_yuzheng_basis(pinned.documents[first.evidence["docindex"]])
        assert "claim_anchor" not in first.evidence
        assert not any("iWWtmsKmGgM" in p.source["url"] for p in pinned.retrieve(q, intent="understand"))
    assert "39147410" in pinned.retrieve("采访录完才发现声音坏了，还有救吗？")[0].evidence["document_id"]


def test_pinned_dates_and_exact_anchors(pinned):
    if not pinned.knowledge.claims:
        assert not (pinned.root / "catalog/claims.json").exists()
        return
    for q, target in [("小龙虾为什么不推荐？", "h_yCYBRzbVw"), ("为什么你不看好通用机器人？", "39271709")]:
        ps = pinned.retrieve(q)
        assert target in ps[0].evidence["document_id"]
        assert len({p.evidence["work_id"] for p in ps[:3]}) == 3
        assert model_evidence(ps[0])["attribution"]["focus_quote"] in ps[0].source["excerpt"]
    ps = pinned.retrieve("立正这几年对做数据科学家的建议有变化吗？", intent="understand")
    assert [p.source["date"][:4] for p in ps[:2]] == ["2020", "2026"]
    assert ps[0].source["timecode"] == "00:04:36" and ps[0].source["url"].endswith("&t=276s")
    assert all(p.evidence["timeline"] for p in ps[:2])
    assert "发生了变化" in str(model_evidence(ps[0])["attribution"]["notes"])
    assert not pinned.knowledge.anchors(pinned, "为什么不推荐吃小龙虾？")
    assert not pinned.knowledge.anchors(pinned, "2022年大厂 DS 怎么转型？")
    assert not pinned.knowledge.anchors(pinned, "怎么学会游泳？")
    assert pinned.retrieve("我做数据分析师，今年 35 岁，现在转 AI 还来得及吗？", intent="apply")[0].evidence.get("claim_route") == "ds-work"
    assert not pinned.knowledge.anchors(pinned, "ARDS 的职业建议")
    assert not pinned.knowledge.anchors(pinned, "以前的哪一期讲大厂 DS 的职业建议？")


def test_complex_decisions_check_missing_conditions_only(pinned, monkeypatch):
    calls = []
    rank = pinned._ranked
    def counted(*args):
        calls.append(args)
        return rank(*args)
    monkeypatch.setattr(pinned, "_ranked", counted)
    pinned.retrieve("成长型思维怎么用？", intent="understand")
    assert len(calls) == 1
    calls.clear()
    q = "我在大厂做 DS，35 岁，有两个孩子。要不要裸辞去做 AI 产品？"
    private = "本地测试背景-不进入第二轮"
    ps = pinned.retrieve(q, private, intent="apply", limit=12)
    assert len(calls) <= 3 and all(args[1:3] == ("", []) and private not in args[0] for args in calls[1:])
    assert len(ps) <= 12
    if pinned.knowledge.claims:
        assert {"ds-work", "startup-constraints"} <= {p.evidence.get("claim_route") for p in ps[:4]}
        assert any("家庭负担" in model_evidence(p)["attribution"].get("focus_quote", "") for p in ps[:4])
        assert any("验证需求" in p.evidence["excerpt"] for p in ps[:5])
    assert not decision_facets("怎样教孩子自学游泳？")
    calls.clear()
    pinned.retrieve(q, intent="find")
    assert len(calls) == 1


def test_work_groups_keep_windows_and_rebind_ids_without_mutating_sources():
    def source(work):
        return Passage({"id": "S9", "url": "https://example.org/"+work},
                       {"id": "S9", "work_id": work}, False)
    pool = [source(s) for s in "aaabca"]
    ps = arrange(pool, 6, True)
    assert [p.evidence["work_id"] for p in ps] == list("abcaa")
    assert all(p.source["id"] == p.evidence["id"] == f"S{i}" for i, p in enumerate(ps, 1))
    assert ps[0].evidence["work_group"] == ps[-1].evidence["work_group"]
    assert all(p.source["id"] == "S9" and not p.evidence.get("work_group") for p in pool)


def test_authorized_lesson_prefers_contiguous_local_evidence(context_pack):
    source_file(context_pack, "corpus/course-lessons", "decision.md", {
        "id": "lesson-1", "title": "成本和时间", "source_type": "course-lesson",
        "source_url": "https://example.org/lesson", "source_family": "lesson", "author": "Yuzheng Sun",
        "content_origin": "yuzheng-published-text", "evidence_role": "published-source",
        "yuzheng_stance_weight": "direct", "rights_scope": "publisher-authorized-course-text",
        "text_access": "public", "source_visibility": "members-only",
        "license": "LicenseRef-Lizheng-Reference-Use-1.0",
    }, "成本很重要。" + "一个开场例子。" * 124 + "\n\n这里衡量成本与时间的关系。" + "另一个例子。" * 120)
    ix = ContextIndex(context_pack)
    ix.load()
    i = next(n for n, d in enumerate(ix.documents) if d.source_id == "lesson-1")
    d = ix.documents[i]
    p = ix.passage(i, d, "S4", d.source_url, "成本很重要。")
    chosen = lesson_window(ix, p, {"成本": 4, "时间": 4}, [])
    assert "成本与时间" in chosen.source["excerpt"] and len(chosen.source["excerpt"]) <= 500
    assert chosen.source["id"] == "S4" and chosen.source["source_visibility"] == "members-only"


def test_search_and_sse_link_only_other_verified_editions(context_pack, monkeypatch):
    monkeypatch.delenv("AI_BUILDER_TOKEN", raising=False)
    base = "https://www.youtube.com/watch?v=testvideo"
    versions = [{"url": u, "title": "Title", "kind": kind, "access": access} for u, kind, access in [
        (base, "edition", "public"), (base+"member", "edition", "members-only"),
        (base+"short", "clip", "public"), ("https://www.xiaoyuzhoufm.com/episode/sample", "edition", "unknown"),
        ("https://other.invalid/unrelated", "edition", "public")]]
    path = context_pack/"catalog/works.json"
    path.write_text(json.dumps({"schema_version": 1, "works": [{"work_id": "work", "editions": versions}]}))
    with TestClient(create_app(context_pack)) as client:
        response = client.get("/api/search", params={"q": "职业选择"}).json()
        result = events(client.post("/api/ask", json={"intent":"find", "question":"职业选择"}))[-1][1]
    for data in [response, result]:
        s = next(s for s in data["sources"] if s["url"].startswith(base))
        assert list(data["editions"]) == [s["id"]]
        assert [e["platform"] for e in data["editions"][s["id"]]] == ["YouTube 会员", "小宇宙"]
        assert "editions" not in s
    assert not Knowledge().editions_for(response["sources"])


def test_route_needs_independent_signals_even_without_a_catalogue():
    from server.knowledge import matches_route
    groups = [["教程", "学会"], ["学会", "检验", "怎么学"]]
    assert not matches_route("怎么学会游泳", groups)
    assert not matches_route("我真的学会了吗", groups)
    assert matches_route("看完教程能算学会了吗", groups)
    assert matches_route("怎么检验自己真的学会了", groups)


def test_examples_need_task_subject_and_eligibility_not_access_tier():
    from types import SimpleNamespace
    from server.knowledge import promote_example
    briefs = [SimpleNamespace(family=i, title=t) for i, t in enumerate(
        ["一般验证方法", "项目 1：下载素材", "实战：图像标注", "示例：图像标注训练"])]
    semantic = [{"docindex": 3, "score": .7}, {"docindex": 2, "score": .5, "segment": 4}]
    order = [(5, 0), (2, 1)]
    offsets = {}
    def promote(q, topics):
        return promote_example(q, topics, briefs, {0, 1, 2}, order, semantic, offsets)
    assert [r[1] for r in promote("怎么给图片分类？", ["图片", "分类"])] == [0, 2, 1]
    assert offsets == {2: 4}
    assert promote("怎么验证文档", ["验证", "文档"]) == order
    assert promote("图像为什么重要", ["图像"]) == order
    assert promote("旧版课程怎么标注", ["标注"]) == order


def test_pinned_chapter_method_does_not_turn_into_syllabus(pinned):
    q = "AI Builders 第二模块里说的方法，怎么用到我的周报？"
    assert pinned.factual_lookup(q) is None
    assert pinned.factual_lookup(q, supplement=True) is None
    q2 = "我想把 AI Builders 模块二的方法带到自己的项目"
    assert pinned.factual_lookup(q2) is None and pinned.factual_lookup(q2, supplement=True) is None
    assert pinned.factual_lookup("AI Builders 哪些模块是必修？").passages
    assert pinned.factual_lookup("AI Builders 第二模块的整章原文逐段发我").passages[0].evidence.get("fact_limit")
