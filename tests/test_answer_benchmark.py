"""Benchmark sampling and blinded judging use fake providers only."""
import asyncio
import json
from pathlib import Path
from types import SimpleNamespace

import httpx
import pytest

from scripts import answer_benchmark as bench
from scripts import evidence_eval as evidence
from test_evidence_benchmark import case, fixture

CRITERIA = ("relevance", "faithfulness", "attribution", "time", "limitations", "readability")


def judgment():
    def side():
        return {"scores": {criterion: 4 for criterion in CRITERIA}, "problems": [], "critical_errors": [],
                "task_fulfillment": "complete", "honest_missing_input": True}
    return {"A": side(), "B": side(), "preference": "A", "reason": "Evidence matches."}


def test_blind_assignment_is_stable_and_uses_both_orders():
    rows = [bench.blind_order(str(i), 0, "seed") for i in range(20)]
    assert rows == [bench.blind_order(str(i), 0, "seed") for i in range(20)]
    assert {row["A"] for row in rows} == {"baseline", "candidate"}


def test_failed_retrieval_abstention_never_becomes_corpus_absence_or_task_success():
    answered = case()
    state = bench.answer_state(answered, {"any_reference_hit": False}, {"status": "unsupported"})
    assert state == "retrieval_missed_and_abstained"
    negative = case(refs=[])
    negative["expect"] = "unsupported"
    assert bench.answer_state(negative, {}, {"status": "unsupported"}) == "corpus_absence_expected"
    report = bench.generation_summary([{"id": "q", "repeat": 0, "answer": {"status": "unsupported"},
                                       "status_ok": False, "evidence_state": state, "seconds": .1}])
    assert len(report["status_mismatches"]) == 1
    assert report["evidence_states"][state] == 1


@pytest.mark.parametrize("mutation", ["missing-criterion", "bool-score", "unsubstantiated-critical"])
def test_judge_requires_the_common_rubric_and_concrete_critical_errors(monkeypatch, mutation):
    monkeypatch.setattr(bench, "rubric", lambda: {criterion: criterion for criterion in CRITERIA})
    value = judgment()
    if mutation == "missing-criterion":
        del value["A"]["scores"]["faithfulness"]
    elif mutation == "bool-score":
        value["A"]["scores"]["faithfulness"] = True
    else:
        value["A"]["critical_errors"] = [{"criterion": "attribution", "text": ""}]
    with pytest.raises(ValueError):
        bench.validate_judgment(value)


@pytest.mark.parametrize("optional_guidance", [True, False])
def test_paired_judge_sees_gold_and_actual_inputs_once_per_repeat(tmp_path, monkeypatch, optional_guidance):
    monkeypatch.setattr(bench, "ROOT", tmp_path)
    monkeypatch.setattr(bench, "rubric", lambda: {criterion: criterion for criterion in CRITERIA})
    gold = fixture(tmp_path / "data/context")
    if not optional_guidance:
        content = json.loads(gold.read_text())
        for row in content["cases"]:
            row.pop("good", None)
        gold.write_text(json.dumps(content, ensure_ascii=False))
    output = tmp_path / ".local/judge.json"
    reports = {}
    for side in ("baseline", "candidate"):
        path = tmp_path / ".local" / (side + ".json")
        value = {"fixture_sha256": evidence.digest(gold.read_bytes()), "context_commit": "a" * 40,
                 "query_vector_sha256": "same", "answer_model": "same-model", "summary": {},
                 "inputs": {"q": {"route": "find-person", "model_messages": [{"role": "user", "content": "original question"}],
                                   "sources": [{"id": "S1", "excerpt": "Only this excerpt reached this answer."}],
                                   "source_snapshots": [{"excerpt": "Hidden full text must not reach the judge as actual input."}]}},
                 "runs": [{"id": "q", "repeat": repeat, "answer": {"status": "sources-only", "summary": "Missing evidence",
                           "sources": [{"id": "S1", "title": "Public source", "url": "https://example.org/source",
                                        "excerpt": "Only this excerpt reached this answer."}]},
                           "evidence_state": "retrieval_missed_and_abstained"} for repeat in range(2)]}
        evidence.private_write(path, value)
        reports[side] = path
    captured = []
    def provider(request):
        payload = json.loads(request.content)
        captured.append(payload)
        value = judgment()
        value["A"]["critical_errors"] = [{"criterion": "faithfulness", "text": "A specific sentence conflicts with a specific excerpt."}]
        return httpx.Response(200, json={"choices": [{"message": {"content": json.dumps(value)}}]})
    args = SimpleNamespace(output=output, baseline=reports["baseline"], candidate=reports["candidate"],
                           fixture=gold, split=None, cases=None, seed="seed", concurrency=2)
    async def run():
        async with httpx.AsyncClient(transport=httpx.MockTransport(provider)) as client:
            return await bench.judge(args, "private-test-token", client)
    report = asyncio.run(run())
    assert len(captured) == 2 and report["summary"]["judged_runs"] == 2
    for payload in captured:
        shown = json.loads(payload["messages"][1]["content"])
        assert set(shown["answers"]) == {"A", "B"}
        assert all("evidence_state" not in v for v in shown["answers"].values())
        assert all("model_messages" not in v["actual_model_input"] for v in shown["answers"].values())
        assert all(v["actual_model_input"]["sources"] == v["answer"]["sources"] for v in shown["answers"].values())
        assert shown["independent_gold"][0]["anchors"] == ["乙的独立证据。"]
        assert "Hidden full text" not in json.dumps(shown)
        assert "baseline" not in json.dumps(shown) and "candidate" not in json.dumps(shown)
    for row in report["pairs"]:
        assert row["judgment"][row["order"]["A"]]["critical_errors"]
    assert "private-test-token" not in output.read_text()
    args.reuse_report, args.output, args.reuse_only = output, output.with_name("reused.json"), True
    reused = asyncio.run(bench.judge(args, ""))
    assert len(captured) == 2 and all(r.get("reused") for r in reused["pairs"])
    # A malformed first response must not spend the rest of a serial batch.
    calls = []

    async def broken_batch():
        def broken(request):
            calls.append(request)
            return httpx.Response(200, json={})
        broken_args = SimpleNamespace(**vars(args))
        broken_args.output = output.with_name("broken.json")
        broken_args.reuse_report, broken_args.reuse_only, broken_args.concurrency = None, False, 1
        async with httpx.AsyncClient(transport=httpx.MockTransport(broken)) as client:
            return await bench.judge(broken_args, "fake", client)

    failed = asyncio.run(broken_batch())
    assert failed["stopped"] and failed["pairs"][1]["skipped"] and len(calls) == 1

    old_prompt = bench.judge_prompt()
    monkeypatch.setattr(bench, "judge_prompt", lambda: old_prompt + " Changed evaluation instruction.")
    args.output = output.with_name("changed-judge.json")
    changed = asyncio.run(bench.judge(args, ""))
    assert changed["stopped"] and len(captured) == 2


def reordered_generated_answer():
    from server.answers import ModelAnswer, assemble_answer, model_evidence
    from server.retrieval import Passage
    passages = []
    for i, text in enumerate(("第14课的原始片段。", "第15课未被引用的另一人片段。", "第三份原始片段。", "第四份原始片段。"), 1):
        source = {"id": f"S{i}", "title": f"Synthetic source {i}", "url": f"https://example.org/source-{i}",
                  "date": "2025-01-01", "excerpt": text, "author": "Synthetic author", "source_type": "community-post"}
        passages.append(Passage(source, {**source, "data_layer": "raw", "content_origin": "yuzheng-published-text"}, False))
    model = ModelAnswer(status="answered", summary="先看第三份证据[S3]。", sections=[{
        "heading": "再比较两个条件", "body": "这里保留第一份和第四份的条件[S1][S4]。",
        "source_ids": ["S1", "S4"], "kind": "synthesis"}], followups=["还有哪些条件？"],
        clarifying_questions=[], limitations="需要保留原文条件。", source_reasons=[], slug="synthetic-test")
    run = {"answer": assemble_answer(model, passages), "validated_model_answer": model.model_dump(),
           "evidence_state": "expected_evidence_available"}
    saved = {"route": "generate", "sources": [model_evidence(p) for p in passages],
             "source_snapshots": [{**p.evidence, "full_source_text": "HIDDEN BODY MUST NEVER REACH THE JUDGE"} for p in passages],
             "model_messages": [{"role": "system", "content": "PRIVATE SYSTEM PROMPT MUST NOT REACH THE JUDGE"}]}
    return run, saved


def test_judge_proves_nontrivial_reordering_and_source_removal_without_losing_input():
    import copy
    run, saved = reordered_generated_answer()
    original = copy.deepcopy((run, saved))
    shown, mapping = bench.judge_evidence(run, saved)
    assert mapping["public_to_retrieval"] == {"S1": "S3", "S2": "S1", "S3": "S4"}
    assert mapping["unreferenced_to_retrieval"] == {"U1": "S2"}
    sources = {source["id"]: source for source in shown["actual_model_input"]["sources"]}
    assert sources["S2"]["excerpt"] == "第14课的原始片段。"
    assert sources["U1"]["excerpt"] == "第15课未被引用的另一人片段。"
    assert "[S2][S3]" in shown["answer"]["sections"][0]["body"]
    assert shown["answer"]["sections"][0]["source_ids"] == ["S2", "S3"]
    assert shown["answer"] == run["answer"] and len(sources) == len(saved["sources"]) == 4
    for label, source in sources.items():
        original_id = (mapping["public_to_retrieval"] | mapping["unreferenced_to_retrieval"])[label]
        assert {**source, "id": original_id} == next(s for s in saved["sources"] if s["id"] == original_id)
    assert "HIDDEN BODY" not in json.dumps(shown) and "PRIVATE SYSTEM PROMPT" not in json.dumps(shown)
    assert (run, saved) == original


@pytest.mark.parametrize("mutation", ["public-excerpt", "snapshot-excerpt", "ambiguous-identity"])
def test_judge_never_guesses_a_source_mapping_or_adds_unseen_body(mutation):
    import copy
    run, saved = reordered_generated_answer()
    if mutation == "public-excerpt":
        run["answer"]["sources"][0]["excerpt"] = "Extra body that the model never received."
    elif mutation == "snapshot-excerpt":
        saved["source_snapshots"][0]["excerpt"] = "Extra body that the model never received."
    else:
        saved["sources"].append({**copy.deepcopy(saved["sources"][0]), "id": "S5"})
        saved["source_snapshots"].append({**copy.deepcopy(saved["source_snapshots"][0]), "id": "S5"})
    with pytest.raises(ValueError):
        bench.judge_evidence(run, saved)


def test_complete_validated_repeats_use_direct_production_functions_with_fake_provider(tmp_path, monkeypatch):
    root = Path(__file__).resolve().parents[1]
    monkeypatch.setattr(bench, "ROOT", tmp_path)
    old = json.loads((root / "tests/fixtures/retrieval-eval.json").read_text())["items"][0]
    row = {**case(refs=[]), "question": old["question"], "intent": old["intent"], "expect": "any"}
    lock = json.loads((root / "data/context-lock.json").read_text())
    gold = tmp_path / "fixture.json"
    gold.write_text(json.dumps({"schema_version": 1, "context_commit": lock["source_commit"], "refs": {}, "cases": [row]}))
    impl = evidence.implementation(root)
    query = evidence.semantic_query(row, impl.semantic)
    cache = tmp_path / ".local/vectors.json"
    evidence.private_write(cache, {"schema_version": 1, "model": impl.semantic.EMBEDDING_MODEL, "dimensions": impl.semantic.DIMENSIONS,
                                   "queries": {evidence.digest(query.encode()): {"query": query, "vector": old["vector"]}}})
    output = tmp_path / ".local/answers.json"
    args = SimpleNamespace(output=output, implementation=root, fixture=gold, split=None, cases=None,
                           vectors_cache=cache, model="gpt-5", repeats=2, concurrency=2)
    requests = []
    def provider(request):
        payload = json.loads(request.content)
        requests.append(payload)
        if "stream" not in payload:
            return httpx.Response(200, json={"choices": [{"message": {"content": '{"source_ids":["S1"]}'}}]})
        value = {"status": "answered", "summary": "合成测试回答。", "sections": [
            {"heading": "合成测试判断", "body": "合成测试转述。[S1]", "source_ids": ["S1"], "kind": "synthesis"}],
                 "followups": [], "clarifying_questions": [], "limitations": "", "source_reasons": [], "slug": "synthetic-test"}
        return httpx.Response(200, json={"choices": [{"message": {"content": json.dumps(value)}, "finish_reason": "stop"}]})
    async def run():
        async with httpx.AsyncClient(transport=httpx.MockTransport(provider)) as client:
            return await bench.generate(args, "private-test-token", client)
    report = asyncio.run(run())
    assert len(requests) == 4 and report["summary"]["completed"] == 2
    assert all(run["validated_model_answer"]["sections"] for run in report["runs"])
    answer_requests = [r for r in requests if "stream" in r]
    assert all(r["actual_input"]["model_messages"] == answer_requests[0]["messages"] for r in report["runs"])
    assert all(len(r["actual_input"]["sources"]) == 1 for r in report["runs"])
    assert report["inputs"]["q"]["sources"]
    assert "private-test-token" not in output.read_text() and output.stat().st_mode & 0o777 == 0o600
    args.reuse_report, args.output, args.reuse_only = output, output.with_name("reused.json"), True
    reused = asyncio.run(bench.generate(args, ""))
    assert len(requests) == 4 and reused["summary"]["reused_runs"] == 2
    assert reused["summary"]["case_variation"]["q"]["new_measurements"] == 0
    with pytest.raises(ValueError, match="Output already exists"):
        asyncio.run(bench.generate(args, ""))
    # Resume one interrupted answer: preserve the successful row and paid selection.
    interrupted = json.loads(output.read_text())
    failed = interrupted["runs"][1]
    for key in ("answer", "validated_model_answer", "status_ok", "evidence_state"):
        failed.pop(key, None)
    failed["error"] = "interrupted"
    partial = output.with_name("interrupted.json")
    evidence.private_write(partial, interrupted)
    args.reuse_report, args.output, args.retry_errors = partial, output.with_name("resumed.json"), True
    resumed = asyncio.run(run())
    assert len(requests) == 5 and resumed["summary"]["completed"] == 2
    assert resumed["runs"][0]["reused"] and resumed["runs"][1]["selection_reused"]


def test_full_answers_cannot_accidentally_be_written_to_public_docs(tmp_path, monkeypatch):
    monkeypatch.setattr(bench, "ROOT", tmp_path)
    with pytest.raises(ValueError, match=".local"):
        bench.require_private_output(tmp_path / "docs/answers.json")


def test_opt_in_pipeline_pair_rejects_changed_code_sources_or_fallback():
    import copy
    user = {"role": "user", "content": "same"}
    a = {"answer_model": "deepseek-v4-flash", "implementation_sha256": "a"*64, "backup_model": None,
         "fixture_sha256": "b"*64, "context_commit": "c"*40, "query_vector_sha256": "d"*64,
         "inputs": {"q": {"route": "generate", "request": {"question":"demo"}, "sources":[{"id":"S1"}],
                           "model_messages": [{"role":"system", "content":"stream"}, user], "source_snapshots":[{"id":"S1"}]}}}
    b = copy.deepcopy(a)
    b["answer_model"] = "deepseek-v4-pro"
    b["inputs"]["q"]["model_messages"][0]["content"] = "other transport"
    with pytest.raises(ValueError, match="answer_model"):
        bench.check_pair(a, b)
    bench.check_pair(a, b, True)
    for key, value in [("implementation_sha256", "changed"), ("backup_model", "fallback"), ("context_commit", "other")]:
        with pytest.raises(ValueError):
            bench.check_pair(a, {**b, key: value}, True)
    for field in ("sources", "request", "model_messages", "source_snapshots"):
        changed = copy.deepcopy(b)
        changed["inputs"]["q"][field] = []
        with pytest.raises(ValueError):
            bench.check_pair(a, changed, True)
