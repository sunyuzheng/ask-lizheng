"""Exercise the production lookup, eligibility, model validation, SSE and public projection offline."""
import json

import httpx
import pytest
from fastapi.testclient import TestClient

from server.answers import checked_addresses
from server.app import create_app
from server.retrieval import ContextIndex
from test_backend import context_pack, events, source_file


FAQ = "https://example.org/faq"
OLD = "https://example.org/summer"
SOURCES = [
    ("builders", "AI Builders", ["AI buidler"], "duration", "current", ["多久", "多长时间"], "AI Builders 核心学习约40小时，包含读教材和动手。"),
    ("architect", "AI Architect", [], "duration", "current", ["多久", "多长时间"], "AI Architect 耗时视自己的项目大小而定。"),
    ("plan", "完整计划", ["Academy", "超线性学院"], "path", "current", ["怎么学", "顺序"], "按 AI Coding、AI Builders、AI Architect 的顺序学。"),
    ("access", "完整计划", ["Academy", "超线性学院"], "access", "current", ["终身", "权益", "能学"], "三门课终身并含12个月 Stay。"),
    ("stay", "单独 Stay", ["Stay"], "access", "current", ["会员", "能学"], "单独 Stay 会员期内可学 AI Coding 和《真本事》。"),
    ("legacy", "Agentic AI", [], "access", "legacy", ["已购", "权限"], "已购 Agentic AI 仍可回看。"),
    ("statsig", "立正", ["孙煜征"], "career", "record", ["Statsig", "工作经历"], "立正曾在 Statsig 任 Principal Data Scientist。"),
]


@pytest.fixture
def fact_pack(context_pack):
    metadata = {"source_type": "course-page", "source_visibility": "public", "text_access": "public",
                "rights_scope": "first-party", "license": "CC-BY-4.0", "author": "Yuzheng Sun",
                "content_origin": "yuzheng-published-text", "evidence_role": "published-source",
                "yuzheng_stance_weight": "direct", "source_url": FAQ, "id": "faq", "title": "官方说明"}
    folder = "corpus/course-pages"
    source_file(context_pack, folder, "facts.md", metadata, "\n\n".join(r[-1] for r in SOURCES))
    source_file(context_pack, "corpus/community-posts", "summer.md",
                {**metadata, "id": "summer", "source_url": OLD, "title": "8月旧版 Academy 课程公告", "source_type": "community-post"},
                "8月旧版 Academy 课程公告曾列出 AI Builders 五个核心视频和四门课终身权益。")
    rows = [{"id": key, "subject": sub, "aliases": aliases, "facet": facet, "scope": scope, "match_terms": terms,
             "value": val, "source": {"path": folder + "/facts.md", "url": FAQ, "quote": val}}
            for key, sub, aliases, facet, scope, terms, val in SOURCES]
    path = context_pack / "catalog/current-facts.json"
    path.parent.mkdir(exist_ok=True)
    path.write_text(json.dumps({"schema_version": 1, "facts": rows}, ensure_ascii=False))
    return context_pack


def lookup_index(pack):
    index = ContextIndex(pack)
    index.load()
    return index


def lookup_sources(index, q, **kwargs):
    lookup = index.factual_lookup(q, **kwargs)
    return None if lookup is None else [p.source["excerpt"] for p in lookup.passages]


def test_subject_time_and_identity(fact_pack):
    ix = lookup_index(fact_pack)
    assert lookup_sources(ix, "超线性学院的AI buidler课程和AI architect课程完成学习要用多长时间") == [SOURCES[0][-1], SOURCES[1][-1]]
    assert lookup_sources(ix, "怎么学Academy的课程呢") == [SOURCES[2][-1]]
    assert lookup_sources(ix, "新购完整计划的终身权益呢") == [SOURCES[3][-1]]
    assert lookup_sources(ix, "单独 Stay 会员能学什么") == [SOURCES[4][-1]]
    assert lookup_sources(ix, "已购 Agentic AI 权限还在吗") == [SOURCES[5][-1]]
    assert lookup_sources(ix, "8月公告里 Academy 的权益") is None
    assert any(p.source["url"] == OLD for p in ix.retrieve("8月旧版 Academy 的课程公告", intent="understand"))
    assert lookup_sources(ix, "立正过去在 Statsig 的职位") == [SOURCES[6][-1]]
    assert ix.factual_lookup("立正现在在 Statsig 做什么").gap
    assert lookup_sources(ix, "我在 Statsig 的职位") is None
    assert lookup_sources(ix, "立正访谈的嘉宾在 Statsig 做什么") is None
    assert lookup_sources(ix, "AI Builders多久", intent="find") == [SOURCES[0][-1]]
    assert lookup_sources(ix, "为什么 AI Builders 要这么多久") is None
    assert lookup_sources(ix, "AI BuildersPro 要多久") is None
    history = [{"question": "AI Architect 是什么课", "summary": "用户摘要猜了100小时"}]
    assert lookup_sources(ix, "那要多久？", history=history) == [SOURCES[1][-1]]
    assert lookup_sources(ix, "那 AI Builders 多久？", history=history) == [SOURCES[0][-1]]
    assert ix.factual_lookup("那要多久？", history=[{"question": "AI Builders 与 AI Architect 怎么选"}]).gap
    for q in ["AI Builders Pro Max 2028 需要多久", "AI Builders 专业版要多久", "AI Builders 和水彩课一共多久",
              "AI Builders 和水彩课分别要多久", "立正在2025年时在 Statsig 吗？"]:
        assert ix.factual_lookup(q).gap, q
    assert lookup_sources(ix, "以前买过 Agentic AI，权限还在吗") == [SOURCES[5][-1]]
    assert ix.factual_lookup("现在买 Agentic AI 有权限吗").gap
    assert lookup_sources(ix, "请问立正，小王的 Statsig 经历是什么？") is None
    assert lookup_sources(ix, "立正和小王是否同时在 Statsig 工作过") is None
    assert lookup_sources(ix, "立正对 Statsig 的评价是什么") is None
    assert ix.factual_lookup("那要多久？", history=[{"question": "AI Builders Pro Max 2028 怎么学"}]).gap
    assert lookup_sources(ix, "那现在权限呢", history=[{"question": "我以前买过 Agentic AI"}]) == [SOURCES[5][-1]]


def entry_pack(pack, facet, standalone=()):
    line = "想先认识这里的人和内容？先逛免费社区（https://example.org/community）"
    md = pack / "corpus/course-pages/facts.md"
    if line not in md.read_text():
        md.write_text(md.read_text() + "\n\n" + line + "\n")
    catalog = pack / "catalog/current-facts.json"
    rows = json.loads(catalog.read_text())
    rows["facts"] = [r for r in rows["facts"] if r["id"] != "entry"] + [{
        "id": "entry", "subject": "免费社区", "aliases": ["课代表社区", "超线性学院社区"], "facet": facet, "scope": "current",
        "match_terms": ["怎么加入", "怎么注册", "要钱"], "value": line,
        "source": {"path": "corpus/course-pages/facts.md", "url": FAQ, "quote": line},
        **({"standalone_names": list(standalone)} if standalone else {})}]
    catalog.write_text(json.dumps(rows, ensure_ascii=False))
    return line


def test_where_to_join_the_free_community_is_its_own_kind_of_fact(fact_pack):
    line = entry_pack(fact_pack, "entry")
    ix = lookup_index(fact_pack)
    # The line is never the whole answer: it is placed first in ordinary retrieval and the answer is written from
    # everything found, so a question about the membership inside the community is not sent to the free door.
    for q in ["怎么加入课代表社区", "课代表社区怎么注册", "超线性学院社区怎么注册", "课代表社区的会员怎么加入"]:
        assert ix.factual_lookup(q) is None, q
        pinned = ix.factual_lookup(q, supplement=True)
        assert pinned and not pinned.gap and [p.source["excerpt"] for p in pinned.passages] == [line], q
        first = ix.retrieve(q, intent="understand")[0]
        assert first.source["excerpt"] == line and first.evidence["supplement"], q
    # How to join a product is not this fact, and not a fact reported as missing: it keeps ordinary retrieval.
    # The academy's bare name is the course plan's name here, so 怎么加入超线性学院 is one of these.
    for q in ["怎么加入单独 Stay", "怎么加入完整计划", "Academy怎么注册", "Agentic AI怎么加入", "怎么加入超线性学院"]:
        assert ix.factual_lookup(q) is None, q
    assert lookup_sources(ix, "课代表社区值得加入吗") is None
    assert lookup_sources(ix, "超线性学院的终身权益") == [SOURCES[3][-1]]
    # The same line filed under a kind the products already have turns their questions into gaps.
    entry_pack(fact_pack, "access")
    assert lookup_index(fact_pack).factual_lookup("怎么加入单独 Stay").gap


def test_a_word_that_names_the_community_only_where_it_stands_alone(fact_pack):
    """On this site 社区 said with no owner is his community; with something claiming it, it is not (2026-12-05)."""
    from server.answer_contract import model_evidence
    line = entry_pack(fact_pack, "entry")
    assert lookup_index(fact_pack).factual_lookup("加入社区要钱吗", supplement=True) is None
    entry_pack(fact_pack, "entry", standalone=["社区", "社群"])
    ix = lookup_index(fact_pack)
    for q in ["加入社区要钱吗", "社区怎么加入", "社区要钱吗？", "怎么加入社区", "我想加入社区，要钱吗", "社区入口怎么注册", "加入社群要钱吗"]:
        pinned = ix.factual_lookup(q, supplement=True)
        assert pinned and not pinned.gap and [p.source["excerpt"] for p in pinned.passages] == [line], q
    first = model_evidence(ix.retrieve("加入社区要钱吗", intent="understand")[0])
    assert first["excerpt"] == line and any("提问里的「社区」就是「免费社区」" in note for note in first["attribution"]["notes"])
    # Someone else's, a kind of community, a platform's, or the first half of another word.
    for q in ["怎么加入付费社区", "开源社区怎么加入", "我的社区怎么加入", "怎么加入一个技术社区", "做社区要钱吗", "Reddit 社区怎么加入",
              "如何加入 Example Hub 社区", "社区运营要钱吗", "社区团购怎么加入", "知识星球社群要钱吗"]:
        assert ix.factual_lookup(q, supplement=True) is None, q
    # The listed names still win, and a question about something inside it keeps the ordinary path.
    assert [p.source["excerpt"] for p in ix.factual_lookup("怎么加入课代表社区", supplement=True).passages] == [line]
    assert ix.factual_lookup("加入社区要钱吗") is None


def test_a_fact_placed_first_says_which_name_was_asked_and_that_it_is_the_present(fact_pack):
    from server.answer_contract import model_evidence
    line = entry_pack(fact_pack, "entry")
    ix = lookup_index(fact_pack)
    whose = "给写回答的人（不是这一页上的话；照着做，回答里不引用、不提到这句话）："
    said_now = whose + "这一条按现在的页面核对过，讲的是现在；问现在的情况按它回答。别的来源讲的是各自发表时的情况，只当作当时的事来讲，不和这一条合起来当成现在的办法。"
    # Asked by a nickname: the model is told the nickname is this subject, and that the line is the present.
    first = model_evidence(ix.retrieve("怎么加入课代表社区", intent="understand")[0])
    assert first["excerpt"] == line and first["subject"] == "免费社区"
    assert first["attribution"]["notes"][-2:] == [whose + "提问里的「课代表社区」就是「免费社区」，叫法不同，是同一个。回答里直接用。", said_now]
    # Asked by its own name: nothing to translate.
    own = model_evidence(ix.retrieve("怎么加入免费社区", intent="understand")[0])
    assert own["excerpt"] == line and own["attribution"]["notes"][-1] == said_now
    assert not any("叫法不同" in note for note in own["attribution"]["notes"])
    # A record of the past placed first is not called the present.
    record = model_evidence(ix.retrieve("立正的工作经历里 Statsig 那段，对我转行有什么启发？", context="我是数据分析师", intent="apply")[0])
    assert record["subject"] == "立正" and said_now not in record["attribution"]["notes"]
    # A lookup answered from the facts alone carries neither note: its lines are shown as they are.
    alone = ix.factual_lookup("AI Builders 需要多久")
    assert alone and not any("讲的是现在" in note or "叫法不同" in note
                             for p in alone.passages for note in model_evidence(p)["attribution"]["notes"])
    # Passages that are not facts are untouched.
    for p in ix.retrieve("怎么加入课代表社区", intent="understand")[1:]:
        assert not any("讲的是现在" in note or "叫法不同" in note for note in model_evidence(p)["attribution"]["notes"])


def test_a_line_that_is_only_placed_first_does_not_take_its_pages_turn(fact_pack):
    line = entry_pack(fact_pack, "entry")
    ix = lookup_index(fact_pack)
    # The question names the community and asks about the membership; what the page says about the membership
    # is in the same page as the line. The line goes first and the page is still read for the question.
    found = ix.retrieve("课代表社区的会员能学什么，怎么加入", intent="understand")
    assert found[0].source["excerpt"] == line and found[0].evidence["supplement"]
    own = [p for p in found[1:] if p.source["url"] == FAQ]
    assert len(own) == 1 and not own[0].evidence.get("supplement") and "会员期内" in own[0].source["excerpt"]
    assert len({p.source["id"] for p in found}) == len(found)


def test_application_augments_only_from_the_exact_source(fact_pack):
    from server.current_facts import constrained
    ix = lookup_index(fact_pack)
    q = "AI Builders 需要多久，我每周应该怎么安排？"
    candidates = ix.retrieve(q, context="每周五小时", intent="apply")
    assert candidates[0].source["excerpt"] == SOURCES[0][-1]
    assert candidates[0].evidence["supplement"] and not constrained(candidates)
    assert len({p.source["id"] for p in candidates}) == len(candidates)
    assert sum(p.source["url"] == FAQ for p in candidates) == 1
    historical = ix.retrieve(q, context="我想了解8月旧版课程", intent="apply")
    assert not any(p.evidence.get("supplement") for p in historical)
    assert not any(p.evidence.get("supplement") for p in ix.retrieve("猫的寿命多久", intent="apply"))


def model_response(prompt):
    lines = []
    for s in prompt["sources"]:
        excerpt, subject = s["excerpt"], s["subject"]
        excerpt = excerpt if excerpt.startswith(subject) else subject + "：" + excerpt
        lines.append(excerpt.rstrip("。") + "[" + s["id"] + "]。")
    return {"status": "answered", "summary": lines[0], "sections": [
        {"kind": "source", "heading": "公开说明", "body": "\n".join(lines),
         "source_ids": [s["id"] for s in prompt["sources"]]}], "followups": [],
        "clarifying_questions": [], "source_reasons": [], "limitations": "", "slug": "course-duration"}


@pytest.mark.evidence_selection
@pytest.mark.parametrize("corrupt", [None, "summary", "body", "heading", "followups", "limitations", "source_ids", "omit"])
@pytest.mark.parametrize("intent", ["find", "understand"])
def test_public_entrypoint(fact_pack, monkeypatch, corrupt, intent):
    prompts = []
    monkeypatch.setenv("AI_BUILDER_TOKEN", "offline-test-placeholder")
    monkeypatch.setenv("AI_MODEL", "deepseek-v4-flash")
    monkeypatch.setenv("ASK_OPS_ENABLED", "false")
    def provider(request):
        assert request.url.path.endswith("/chat/completions")
        payload = json.loads(request.content)
        prompt = json.loads(payload["messages"][1]["content"])
        assert [s["subject"] for s in prompt["sources"]] == ["AI Builders", "AI Architect"]
        prompts.append(prompt)
        a = model_response(prompt)
        if not corrupt:
            a = {"order": ["S1", "S2"], "slug": "duration"}
        stale = "每门都要40小时，总共80小时。"
        if corrupt in ("summary", "limitations"):
            a[corrupt] = stale
        elif corrupt == "followups":
            a["followups"] = [stale]
        elif corrupt in ("body", "heading"):
            a["sections"][0][corrupt] = stale
        elif corrupt in ("source_ids", "omit"):
            a = {"order": ["S1", "S3"] if corrupt == "source_ids" else ["S1"], "slug": "duration"}
        content = json.dumps(a, ensure_ascii=False)
        stream = "data: " + json.dumps({"choices": [{"delta": {"content": content}, "finish_reason": "stop"}]}) + "\n\ndata: [DONE]\n\n"
        return httpx.Response(200, text=stream, headers={"content-type":"text/event-stream"})
    app = create_app(fact_pack, httpx.MockTransport(provider))
    with TestClient(app) as client:
        received = events(client.post("/api/ask", json={"question":"AI buidler 与 AI Architect 要多久？", "intent":intent}))
    assert not any(kind == "partial" for kind, _ in received)
    assert all("总共80小时" not in str(v) for _, v in received)
    kind, final = received[-1]
    assert kind == "result"
    assert len(prompts) == (2 if corrupt else 1)
    assert final["status"] == ("sources-only" if corrupt else "answered")
    assert len(final["sources"]) == 2
    for source, row in zip(final["sources"], SOURCES):
        assert source["url"] == FAQ and source["excerpt"] == row[-1]
        assert "fact_subject" not in source
    if not corrupt:
        assert final["sections"][0]["source_ids"] == ["S1", "S2"]
        assert SOURCES[0][-1][:-1] in final["summary"]
        assert "[S2]" in final["sections"][0]["body"]
        assert SOURCES[1][-1][:-1] in final["summary"]


@pytest.mark.parametrize("change", ["quote", "url", "rights", "visibility", "attribution", "license_limit"])
def test_missing_or_ineligible_anchor_never_falls_back_to_old_terms(fact_pack, change):
    catalog = fact_pack / "catalog/current-facts.json"
    rows = json.loads(catalog.read_text())
    row = rows["facts"][0]
    md = fact_pack / row["source"]["path"]
    if change == "quote":
        row["source"]["quote"] = row["value"] = "已从官网移除的口径。"
    elif change == "url":
        row["source"]["url"] = OLD
    elif change == "rights":
        md.write_text(md.read_text().replace('"first-party"', '"third-party"'))
    elif change == "visibility":
        md.write_text(md.read_text().replace('source_visibility: "public"', 'source_visibility: "members-only"'))
    elif change == "attribution":
        md.write_text(md.read_text().replace('"yuzheng-published-text"', '"metadata-only"'))
    elif change == "license_limit":
        text = "字" * 501
        md.write_text(md.read_text().replace(row["value"], text).replace("CC-BY-4.0", "LicenseRef-Original-Rights-Retained"))
        row["value"] = row["source"]["quote"] = text
    catalog.write_text(json.dumps(rows))
    ix = lookup_index(fact_pack)
    assert ix.factual_lookup("AI Builders 多久").gap
    assert ix.factual_lookup("AI Builders 多久，怎么安排？", context="在职", intent="apply").gap
    assert ix.retrieve("AI Builders 多久", intent="understand") == []
    app = create_app(fact_pack, httpx.MockTransport(lambda _: pytest.fail("missing evidence reached the provider")))
    with TestClient(app) as client:
        final = events(client.post("/api/ask", json={"question":"AI Builders 多久"}))[-1][1]
    assert final["status"] == "unsupported" and final["sources"] == []


def test_pinned_release_facts_when_present():
    """The next public-context update runs this against its actual pinned catalog and release."""
    import os
    from pathlib import Path
    path = Path(os.environ.get("ASK_FACTS_TEST_CONTEXT", Path(__file__).resolve().parents[1] / "data/context"))
    if not (path / "catalog/current-facts.json").exists() and "ASK_FACTS_TEST_CONTEXT" not in os.environ:
        pytest.skip("The pinned release predates the current-facts catalog")
    ix = ContextIndex(path, require_lock=True)
    ix.load()
    assert ix.fact_catalog.facts and all(f.passage for f in ix.fact_catalog.facts)
    def exact(q):
        lookup = ix.factual_lookup(q)
        assert lookup and not lookup.gap, q
        return [(p.evidence["fact_subject"], p.source["excerpt"]) for p in lookup.passages]
    duration = exact("超线性学院的AI buidler课程和AI architect课程完成学习要用多长时间")
    assert len(duration) == 2
    assert any(s == "AI Builders" and "40小时" in value and "动手" in value for s,value in duration)
    assert any(s == "AI Architect" and "项目大小" in value and "小时" not in value for s,value in duration)
    plan = exact("怎么学Academy的课程呢")
    assert any("AI Coding → AI Builders → AI Architect" in v for _,v in plan)
    new = exact("新买完整计划包括哪些课，权益有多久？")
    assert any("12个月" in v and "终身" in v for _,v in new)
    assert any("AI Coding → AI Builders → AI Architect" in v for _,v in new)
    assert any("会员期内" in v and "真本事" in v for _,v in exact("单独Stay会员能学哪些课"))
    assert any("仍可回看" in v for _,v in exact("已购 Agentic AI 的老学员还有权限吗"))
    coding = exact("AI Coding 的必修课和选修实战有几节")
    assert any("三节必修" in v and "60到90分钟" in v for _,v in coding)
    assert any("1.5" in v and "选修" in v for _,v in coding)
    assert any("前四个" in v and "后三个" in v for _,v in exact("AI Builders 的主线和选修模块有哪些"))
    assert any("Statsig" in v and "离开后" in v for _,v in exact("立正在 Statsig 的任职与 OpenAI 收购是什么关系？"))
    assert ix.factual_lookup("立正现在是 OpenAI 的员工吗").gap
    assert ix.factual_lookup("AI Builders Pro Max 2028 要多久").gap
    assert ix.factual_lookup("AI Builders 和绘画课总共要多久").gap
    assert ix.factual_lookup("8月旧版 Academy 的课程与权益") is None
    assert ix.factual_lookup("我的工作经历里是否有 Statsig") is None
    # Asking how to join a product is ordinary retrieval, whether or not the release carries the free community's
    # address. With that address filed as an access fact, each of these was answered 当前一手资料不足 (2026-12-04).
    for q in ["怎么加入 Stay Superlinear", "怎么加入 AI Builders 2027", "怎么注册 AI Builders 2027", "Agentic AI 怎么加入",
              "免费社区和会员有什么区别"]:
        assert ix.factual_lookup(q) is None, q
    if any(f.facet == "entry" for f in ix.fact_catalog.facts):
        for q in ["怎么加入课代表社区", "课代表社区怎么注册", "课代表社区的会员怎么加入"]:
            assert ix.factual_lookup(q) is None, q
            first = ix.retrieve(q, intent="understand")[0]
            assert "免费社区（https://" in first.source["excerpt"] and first.evidence["supplement"], q
            # The address in that line is the one address an answer to these may write.
            (address,) = checked_addresses([first])
            assert f"免费社区（{address}）" in first.source["excerpt"], q


def test_historical_answer_can_cite_eligible_old_announcement(fact_pack, monkeypatch):
    monkeypatch.setenv("AI_BUILDER_TOKEN", "offline-placeholder")
    monkeypatch.setenv("AI_MODEL", "deepseek-v4-flash")
    def provider(request):
        prompt = json.loads(json.loads(request.content)["messages"][1]["content"])
        old = next(s for s in prompt["sources"] if "五个核心视频" in s["excerpt"])
        assert not any("subject" in s for s in prompt["sources"])
        text = "8月旧版公告曾列出五个核心视频。"
        a = {"status":"answered", "summary":text, "sections":[{"heading":"8月旧版", "body":text,
             "source_ids":[old["id"]],"kind":"source"}],"followups":[], "clarifying_questions":[]}
        return httpx.Response(200, json={"choices":[{"message":{"content":json.dumps(a)},"finish_reason":"stop"}]})
    app = create_app(fact_pack, httpx.MockTransport(provider))
    with TestClient(app) as client:
        final = events(client.post("/api/ask", json={"question":"8月旧版 Academy 的课程公告当时是怎么说的？"}))[-1][1]
    assert final["status"] == "answered" and final["sources"][0]["url"] == OLD


@pytest.mark.parametrize("mode", ["find", "apply", "understand"])
def test_time_scope_is_independent_of_intent(fact_pack, mode):
    ix = lookup_index(fact_pack)
    assert lookup_sources(ix, "AI Builders 多久", intent=mode) == [SOURCES[0][-1]]
    assert lookup_sources(ix, "当时买过 Agentic AI，现在还有权限吗", intent=mode) == [SOURCES[5][-1]]
    for text in ("8月旧版 AI Builders 要多久", "帮我找以前讲 AI Builders 要多久的那期视频",
                 "哪篇文章提到 AI Builders 要多久？", "旧版 Academy 课程公告的终身权益"):
        assert ix.factual_lookup(text, intent=mode) is None
        assert ix.factual_lookup(text, intent=mode, supplement=True) is None
    assert ix.factual_lookup("立正现在在 Statsig 吗", intent=mode).gap
    assert ix.factual_lookup("新买 Agentic AI 有权限吗", intent=mode).gap
    with TestClient(create_app(fact_pack)) as client:
        found = client.get("/api/search", params={"q": "AI Builders 多久", "intent": mode}).json()["sources"]
        assert [s["url"] for s in found] == [FAQ]


@pytest.mark.evidence_selection
def test_selection_cannot_discard_authoritative_duration_for_old_post(fact_pack):
    import asyncio
    from server.evidence_selection import select_evidence
    ix = lookup_index(fact_pack)
    q = "AI Builders 要多久，怎么安排？"
    passages = ix.retrieve(q, intent="apply")
    old = next(p.source["id"] for p in passages if p.source["url"] == OLD)
    def provider(req):
        return httpx.Response(200, json={"choices": [{"message": {"content": json.dumps({"source_ids": [old]})}}]})
    async def run():
        async with httpx.AsyncClient(transport=httpx.MockTransport(provider)) as client:
            return await select_evidence(client, "test", "gpt-5", {"question": q}, passages)
    assert [p.source["url"] for p in asyncio.run(run())] == [FAQ, OLD]


def test_present_question_after_a_historical_premise(fact_pack):
    ix = lookup_index(fact_pack)
    for mode in ("understand", "apply", "find"):
        for q in ("看过八月的公告，现在 AI Builders 要多久？", "我以前看过讲 AI Builders 的视频，现在要学多久？"):
            assert lookup_sources(ix, q, intent=mode) == [SOURCES[0][-1]]
        assert ix.factual_lookup("我看过旧公告，现在帮我找以前 AI Builders 那期视频", intent=mode) is None
    ps = ix.retrieve("我适合学 AI Builders 吗？", intent="apply")
    assert ps[0].evidence["supplement"] and ps[0].source["url"] == FAQ


@pytest.mark.parametrize("join", ["和", "与", "+", "加上", "、", " and "])
def test_coordinated_course_totals_retain_subjects_and_limits(fact_pack, join):
    ix = lookup_index(fact_pack)
    found = ix.factual_lookup(f"AI Builders {join} Architect 总共要多久？")
    assert not found.gap
    assert [p.evidence["fact_subject"] for p in found.passages] == ["AI Builders", "AI Architect"]
    assert "总时长" in found.passages[0].evidence["fact_limit"]
    assert not ix.factual_lookup("Architect 要多久？")
    assert "fact_limit" not in ix.factual_lookup("AI Builders 要多久？").passages[0].evidence
    assert not any(n == "AI Architect" for _, _, n in ix.fact_catalog.names_in("ai builders 和 aws solutions architect"))


def test_bounded_partial_answer_and_legacy_scope(fact_pack, monkeypatch):
    monkeypatch.setenv("AI_BUILDER_TOKEN", "synthetic")
    monkeypatch.setenv("AI_MODEL", "deepseek-v4-flash")
    def provider(request):
        payload = json.loads(request.content)
        sources = json.loads(payload["messages"][1]["content"])["sources"]
        assert 'order' in payload["messages"][0]["content"]
        content = json.dumps({"order": [p["id"] for p in reversed(sources)], "slug": "order"})
        return httpx.Response(200, json={"choices": [{"message": {"content": content}, "finish_reason": "stop"}]})
    with TestClient(create_app(fact_pack, httpx.MockTransport(provider))) as client:
        def ask(q):
            response = events(client.post("/api/ask", json={"question": q}))
            assert not any(kind == "partial" for kind, _ in response)
            assert response[-1][1]["status"] == "answered"
            return response[-1][1]
        r = ask("AI Builders 和水彩课总共要多久？")
        assert "40小时" in r["summary"] and "总时长" in r["limitations"] and len(r["sources"]) == 1
        assert len(ask("已购 Agentic AI，单独 Stay 会员能学什么？")["sources"]) == 2
        assert "成交价" in ask("完整计划现在多少钱，权益呢？")["limitations"]
        assert "时间" in ask("立正哪年离开 Statsig？")["limitations"]


def test_timing_advice_uses_only_applicable_anchors_but_keeps_real_history(fact_pack):
    ix = lookup_index(fact_pack)
    q = "我每周只有5小时，学完AI Builders和AI Architect要多久，我怎么安排？"
    rows = ix.retrieve(q, intent="apply")
    assert len(rows) == 2 and all(p.evidence.get("supplement") for p in rows)
    assert {p.source["url"] for p in rows} == {FAQ}
    assert any(p.source["url"] == OLD for p in ix.retrieve("8月旧版 Academy 当时怎么安排？", intent="apply"))
    assert any(p.source["url"] == OLD for p in ix.retrieve("AI Builders 多久？每周学完怎么用到项目里？", intent="apply"))


def test_fact_plans_reject_dropped_duplicated_or_invented_ids(fact_pack):
    from server.current_facts import ordered_facts
    rows = lookup_index(fact_pack).factual_lookup("AI Builders 与 AI Architect 多久？").passages
    for order in [["S1"], ["S1", "S1"], ["S1", "S3"], ["S2", "S1", "S2"]]:
        with pytest.raises(ValueError):
            ordered_facts(order, rows)
    assert ordered_facts(["S2", "S1"], rows)["sections"][0]["body"].startswith("AI Architect")


def test_reader_pace_is_application_even_without_an_advice_verb(fact_pack):
    ix = lookup_index(fact_pack)
    q = "我每周5小时，AI Builders 多久能学完？"
    assert ix.factual_lookup(q) is None
    rows = ix.retrieve(q, intent="understand")
    assert len(rows) == 1 and rows[0].evidence["fact_facet"] == "duration"
    assert rows[0].evidence["supplement"]
