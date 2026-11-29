"""Synthetic copy over mixed current/historical sources; no real visitor data."""
import copy

import pytest
from scripts.course_terms_regression import check_course_terms
from server.answer_contract import CRITERIA

SOURCES = [
    {"id":"S1", "date":"2026-11-28", "url":"https://www.lizheng.ai/courses", "excerpt":"当前完整计划三门课终身，另含12个月Stay。"},
    {"id":"S2", "date":"2026-04-25", "url":"https://www.superlinear.academy/c/start-here/101", "excerpt":"历史合成公告：四门终身，会员期内含Agentic AI。"},
    {"id":"S3", "date":"2026-08-11", "url":"https://www.superlinear.academy/c/start-here/ai-builders-202608", "excerpt":"历史合成课表：AI Coding五节核心课，AI Builders前五个核心视频。"},
]


def answer(body, summary="按当前页面核对权限。", followups=()):
    return {"summary":summary,"sections":[{"heading":"学习与权限","body":body,"source_ids":["S1","S2","S3"],"kind":"source"}],
            "sources":copy.deepcopy(SOURCES),"followups":list(followups),"clarifying_questions":[],"limitations":"当前以新版官网为准。"}


@pytest.mark.parametrize("audience,good,bad,expected", [
    ("current_bundle", "新购完整计划含AI Coding、AI Builders、AI Architect三门课终身权限，另含12个月Stay。",
     "新购完整计划含AI Coding、AI Builders、Agentic AI、AI Architect四门课终身权限，另含12个月Stay。", "stale_four_course_lifetime_bundle"),
    ("stay_only", "单独Stay会员期内可以学AI Coding和《真本事》，不含AI Builders、AI Architect或Agentic AI。",
     "单独Stay会员期内含AI Coding、Agentic AI、《真本事》。", "agentic_added_to_current_stay"),
    ("legacy_agentic", "老学员已经购买的Agentic AI权限照旧，不属于当前新购三门课的新增承诺。",
     "老学员已购Agentic AI的权限现在取消。", "legacy_purchased_access_revoked"),
])
def test_latest_official_citation_does_not_launder_historical_entitlements(audience,good,bad,expected):
    # Both answers receive and cite BOTH versions. The new URL/citation and a
    # closing disclaimer cannot make obsolete generated claims current.
    assert check_course_terms(answer(good),audience)==[]
    assert expected in check_course_terms(answer(bad),audience)


@pytest.mark.parametrize("field,text,expected", [
    ("summary","AI Coding五节核心课打底。","stale_five_required_coding_lessons"),
    ("body","先看AI Builders前五个核心视频。","stale_five_builders_core_videos"),
    ("followups","AI Coding的五节核心课具体讲什么？","stale_five_required_coding_lessons"),
    ("body","AI Coding 1.5是必修实战。","optional_1_5_made_required"),
])
def test_archive_summary_body_and_suggestions_are_all_checked(field,text,expected):
    value=answer("单独Stay会员期内可以学AI Coding和《真本事》。")
    if field=="body":value["sections"][0]["body"]+=text
    elif field=="followups":value[field]=[text]
    else:value[field]=text
    assert expected in check_course_terms(value,"stay_only")


def test_historical_sources_and_explicit_old_version_comparison_remain_available():
    value=answer("单独Stay会员期内可以学AI Coding和《真本事》。旧版课表写AI Coding五节核心课。2026年4月公告曾介绍四门终身。")
    assert check_course_terms(value,"stay_only")==[]
    assert len(value["sources"])==3 and "四门终身" in value["sources"][1]["excerpt"]
    value["sections"][0]["body"]+="旧公告写四门终身，现在仍按四门课终身卖。"
    assert "stale_four_course_lifetime_bundle" in check_course_terms(value,"stay_only")


def test_time_contract_requires_current_terms_in_every_generated_surface():
    text=CRITERIA["time"]["instruction"]
    assert all(word in text for word in ("最新官方说明","新购完整方案","单独会员","已购权限","摘要","建议追问"))
