#!/usr/bin/env python3
"""Offline checks for known stale course-term failures in generated visible copy.

This is a narrow regression alarm, not a semantic correctness evaluator or a
production answer gate. Historical source excerpts are intentionally not scanned.
"""
from __future__ import annotations

import argparse
import json
from pathlib import Path
import re
import unicodedata

ROOT = Path(__file__).resolve().parents[1]
SCOPES = {"current_bundle", "stay_only", "legacy_agentic", "all"}


def normalize(text):
    return re.sub(r"\s+", "", unicodedata.normalize("NFKC", text).casefold())


def generated_units(answer):
    for key in ("summary", "limitations"):
        yield "", answer.get(key, "")
    for section in answer.get("sections", []):
        yield "", section.get("heading", "")
        yield section.get("heading", ""), section.get("body", "")
    for key in ("followups", "clarifying_questions"):
        for text in answer.get(key, []):
            yield "", text


def check_course_terms(answer, audience="all"):
    if audience not in SCOPES:
        raise ValueError("Unknown audience")
    issues = set()
    units = list(generated_units(answer))
    visible = normalize("。".join(str(text) for _, text in units))
    if not visible:
        return ["missing_visible_answer"]
    for heading, text in units:
        for sentence in re.split(r"[。！？；\n]", str(text)):
            line = normalize(sentence)
            if not line:
                continue
            scope = normalize(heading) + line
            historical = re.search(r"旧版|旧公告|当时|历史|2026年[48]月|2026-0[48]|老学员|已购|已购买|以前买", scope)
            current = re.search(r"当前|现在|目前|新购|新买家|最新", scope)
            if historical and not current:
                continue
            denies = re.search(r"不是|并非|不含|不包含|不包括|不属于|未包含|没有列入|不能把", line)
            if not denies:
                if re.search(r"[四4]门.{0,24}终身|终身.{0,24}[四4]门", line):
                    issues.add("stale_four_course_lifetime_bundle")
                if "aicoding" in scope and re.search(r"[五5]节.{0,5}核心|[五5]节.{0,5}必修", line):
                    issues.add("stale_five_required_coding_lessons")
                if "aibuilders" in scope and re.search(r"前[五5]个?核心(?:视频|课|模块)", line):
                    issues.add("stale_five_builders_core_videos")
                if "agenticai" in line and re.search(r"stay|会员期|单独会员", scope) and re.search(r"含|包括|可学|可以学", line):
                    issues.add("agentic_added_to_current_stay")
                if re.search(r"1\.5.{0,8}必修", line):
                    issues.add("optional_1_5_made_required")
            if "agenticai" in line and historical and re.search(r"取消|失效|收回|不能再学|不再能学", line) and not re.search(r"不取消|不会取消|不收回|不失效", line):
                issues.add("legacy_purchased_access_revoked")
    if audience in {"all", "current_bundle"}:
        if not all(name in visible for name in ("aicoding", "aibuilders", "aiarchitect")) or not re.search(r"[三3]门.{0,16}终身", visible):
            issues.add("missing_current_three_course_lifetime_scope")
        if not re.search(r"12个月.{0,12}stay|stay.{0,12}12个月", visible):
            issues.add("missing_twelve_month_stay_scope")
    if audience in {"all", "stay_only"}:
        if not all(word in visible for word in ("aicoding", "真本事", "会员期内")):
            issues.add("missing_current_stay_course_scope")
    if audience in {"all", "legacy_agentic"}:
        if "agenticai" not in visible or not re.search(r"(?:已购|已经购买|已购买|购买过).{0,65}(?:照旧|不变|保留|继续)", visible):
            issues.add("missing_legacy_purchased_access_boundary")
    return sorted(issues)


def main(argv=None):
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--answer", type=Path, required=True)
    parser.add_argument("--audience", choices=sorted(SCOPES), default="all")
    args = parser.parse_args(argv)
    value = json.loads(args.answer.read_text())
    issues = check_course_terms(value.get("answer", value), args.audience)
    print(json.dumps({"passed": not issues, "audience": args.audience, "issues": issues, "network_requests": 0}))
    return int(bool(issues))


if __name__ == "__main__":
    raise SystemExit(main())
