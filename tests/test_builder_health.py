import io
import unittest
from unittest.mock import patch
from urllib.error import HTTPError

from scripts import builder_health as health


def failure(code, headers=None):
    return HTTPError("private", code, "sensitive", headers or {}, io.BytesIO(b"secret"))


class HealthTests(unittest.TestCase):
    @patch.object(health.time, "sleep")
    def test_recovers_once_and_fails_if_persistent(self, sleep):
        with patch.object(health.urllib.request, "urlopen", side_effect=[failure(503), io.BytesIO(b"{}")]):
            self.assertEqual(health.get("Builder", health.API), {})
        sleep.assert_called_once_with(5)
        with patch.object(health.urllib.request, "urlopen", side_effect=[TimeoutError(), failure(502)]) as read:
            with self.assertRaisesRegex(health.ProbeError, "^Builder: HTTP 502$"):
                health.get("Builder", health.API)
            self.assertEqual(read.call_count, 2)

    def test_permission_and_quota_errors_are_safe_and_immediate(self):
        for code, reason in [(401, "HTTP 401"), (403, "HTTP 403 (rate limit)"), (429, "HTTP 429")]:
            with patch.object(health.urllib.request, "urlopen", side_effect=failure(code, {"X-RateLimit-Remaining": "0"})) as read:
                with self.assertRaises(health.ProbeError) as error:
                    health.get("GitHub", health.UPSTREAM_MAIN, "secret")
                self.assertEqual(str(error.exception), "GitHub: " + reason)
                read.assert_called_once()

    @patch.dict(health.os.environ, GITHUB_TOKEN="github")
    def test_tokens_are_separate_and_real_alerts_still_fail(self):
        data = [b'{"cost_ceiling_usd":1000,"lifetime_cost_usd":950}', b'{"status":"HEALTHY"}',
                b'{"model_ready":true,"semantic_ready":true,"context_commit":"abc"}',
                b'{"sha":"abc","commit":{"committer":{"date":"2026-12-06T00:00:00Z"}}}']
        with patch.object(health.urllib.request, "urlopen", side_effect=map(io.BytesIO, data)) as read:
            problems, _ = health.check("builder", health.datetime.now(health.timezone.utc))
        self.assertEqual(len(problems), 1)
        self.assertEqual([c.args[0].get_header("Authorization") for c in read.call_args_list],
                         ["Bearer builder", "Bearer builder", None, "Bearer github"])

    def test_course_requires_both_indexes_when_enabled(self):
        for ready in [False, True]:
            with patch.object(health, "get", side_effect=[
                {"cost_ceiling_usd": 1000, "lifetime_cost_usd": 5}, {"status": "HEALTHY"},
                {"model_ready": True, "semantic_ready": True, "paid_course_ready": True,
                 "paid_course_semantic_ready": ready, "context_commit": "abc"},
                {"sha": "abc", "commit": {"committer": {"date": "2026-12-01T00:00:00Z"}}},
            ]):
                problems, _ = health.check("builder", health.datetime.now(health.timezone.utc))
                self.assertEqual(any("课程" in p for p in problems), not ready)
