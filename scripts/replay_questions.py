#!/usr/bin/env python3
"""Replay first questions from the owner's v4 export without a provider, archive or network."""
from __future__ import annotations

import argparse
from collections import Counter
import json
from pathlib import Path
import sys

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT))
from scripts import evidence_eval as evidence

MODES = ("find", "understand", "apply")


def private(path):
    target = path.resolve()
    if not target.is_relative_to(ROOT / ".local") or target == ROOT / ".local":
        raise ValueError("Keep private inputs and reports in the project's ignored .local directory")
    return target


def questions(rows, limit):
    seen = set()
    for row in rows:
        if (row.get("notice_version") != "v4" or row.get("unconfirmed") or row.get("follow_up")
                or row.get("status") in {"generating", "cancelled"} or (row.get("turn_number") or 1) > 1):
            continue
        q = row.get("question")
        if not isinstance(q, str) or not q.strip() or len(q) > 2000 or "应用户要求删除" in q:
            continue
        q = q.strip()
        if q in seen:
            continue
        answer = row.get("answer") or {}
        if "应用户要求删除" in answer.get("summary", "") or any(
                "应用户要求删除" in s.get("body", "") for s in answer.get("sections", [])):
            continue
        seen.add(q)
        # No record id, conversation, identity, background, prior turns or answer body.
        yield {"question": q, "cited": sorted({s["url"].split("&t=")[0] for s in answer.get("sources", [])
                                              if isinstance(s.get("url"), str)})}
        if len(seen) >= limit:
            break


def load_index(root, context):
    impl = evidence.implementation(root)
    ix = impl.retrieval.ContextIndex(context.resolve(), require_lock=True)
    ix.load()
    return impl, ix


def evaluate(impl, ix, cases, modes):
    counts = Counter()
    outcomes = []
    for n, case in enumerate(cases, 1):
        for mode in modes:
            ps = ix.retrieve(case["question"], intent=mode, limit=8)
            urls = [p.source["url"].split("&t=")[0] for p in ps]
            targets = case.get("expected", [])
            if not isinstance(targets, list) or not all(isinstance(t, dict) and t.get("url") and t.get("anchor") for t in targets):
                raise ValueError("Each reviewed target needs a canonical URL and an excerpt anchor")
            hit = [next((i for i, p in enumerate(ps, 1) if urls[i-1] == t["url"]
                        and t["anchor"] in p.evidence.get("excerpt", "")), None) for t in targets]
            counts["queries"] += 1
            counts["empty"] += not ps
            if targets:
                counts["reviewed"] += 1
                counts["all_targets_top3"] += all(h and h <= 3 for h in hit)
                counts["all_targets_top8"] += all(hit)
            if case.get("cited"):
                counts["previously_cited"] += 1
                counts["any_old_citation_top8"] += bool(set(urls).intersection(case["cited"]))
            # Multiple exact facts on a single FAQ are intentional, not a failure of diversity.
            if not any(p.evidence.get("fact_subject") for p in ps):
                counts["ordinary"] += 1
                counts["repeat_in_first_three"] += len(set(urls[:3])) < len(urls[:3])
            outcomes.append({"case": n, "mode": mode, "target_ranks": hit, "count": len(ps)})
    return {"implementation_sha256": evidence.implementation_hash(impl.root), "context_commit": ix.source_revision,
            "stats": dict(counts), "outcomes": outcomes}


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("input", type=Path, help="private v4 Ops JSONL or reviewed case file in .local/")
    parser.add_argument("--freeze", action="store_true", help="save a minimal, deduplicated private case file for review")
    parser.add_argument("--output", type=Path, required=True)
    parser.add_argument("--limit", type=int, default=30)
    parser.add_argument("--baseline", type=Path, help="another checkout, with its own pinned data")
    parser.add_argument("--context", type=Path, default=ROOT / "data/context")
    parser.add_argument("--modes", nargs="+", choices=MODES, default=MODES)
    args = parser.parse_args()
    output = private(args.output)
    if output.exists() or output.with_name(output.name + ".partial").exists() or not 1 <= args.limit <= 200:
        parser.error("Choose a fresh private output and a limit from 1 to 200")
    with private(args.input).open() as src:
        if args.freeze:
            cases = list(questions((json.loads(line) for line in src if line.strip()), args.limit))
        else:
            saved = json.load(src)
            if saved.get("schema") != "question-replay-v1":
                parser.error("Use --freeze first on an Ops export")
            cases = saved["cases"][:args.limit]
    if not cases:
        parser.error("No eligible questions")
    if args.freeze:
        evidence.private_write(output, {"schema": "question-replay-v1", "cases": cases})
        print(json.dumps({"cases": len(cases)}))
        return
    report = {"cases": len(cases), "fixture_sha256": evidence.digest(json.dumps(cases, sort_keys=True).encode()),
              "retrieval": "local only, no semantic query, selector or generation"}
    if args.baseline:
        report["baseline"] = evaluate(*load_index(args.baseline, args.baseline / "data/context"), cases, args.modes)
    report["candidate"] = evaluate(*load_index(ROOT, args.context), cases, args.modes)
    rows = report["candidate"]["outcomes"]
    if "baseline" in report:
        report["regressions"] = [{"case": new["case"], "mode": new["mode"]}
            for old, new in zip(report["baseline"]["outcomes"], rows, strict=True)
            if any(a and (not b or (a <= 3 < b)) for a, b in zip(old["target_ranks"], new["target_ranks"], strict=True))]
    evidence.private_write(output, report)
    print(json.dumps({s: report[s]["stats"] for s in ("baseline", "candidate") if s in report}))
    if report.get("regressions") or any(not all(r["target_ranks"]) for r in rows):
        raise SystemExit("Review missing targets or regressions in the private report")


if __name__ == "__main__":
    main()
