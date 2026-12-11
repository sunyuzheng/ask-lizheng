import json
import pytest
from scripts import replay_questions as replay


def test_freeze_excludes_situations_identifiers_redactions_and_unfinished_rows(tmp_path, monkeypatch):
    monkeypatch.setattr(replay, "ROOT", tmp_path)
    row = {"notice_version": "v4", "record_id": "secret", "conversation_id": "secret", "question": "synthetic",
           "answer": {"summary": "secret", "sources": [{"url":"https://example.org/watch?v=course&t=74s"}]},
           "context": "secret", "status": "answered"}
    cases = list(replay.questions([{**row, **bad} for bad in ({"notice_version":"v3"}, {"status":"generating"},
        {"question":"应用户要求删除"}, {"answer":{"summary":"应用户要求删除"}}, {"follow_up":True},
        {"turn_number":2}, {"unconfirmed":True}, {}, {})], 5))
    assert cases == [{"question":"synthetic", "cited":["https://example.org/watch?v=course"]}]
    assert "secret" not in json.dumps(cases)
    with pytest.raises(ValueError):
        replay.private(tmp_path/"public.json")
    (tmp_path/".local").mkdir()
    (tmp_path/".local"/"outside").symlink_to(tmp_path)
    with pytest.raises(ValueError):
        replay.private(tmp_path/".local"/"outside"/"public.json")
