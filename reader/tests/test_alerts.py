"""Alerting (app/alerts.py, register OPS-005): rate-limited fire-and-forget webhook posts,
the news worker's heartbeat and disk checks, the unhandled-5xx hook in RequestLogMiddleware,
the Stripe webhook hook, and `/healthz` `status: degraded` in hosted mode.

Every delivery is captured in-process (`alerts._send` is patched): no test reaches the network.
"""
import os
import shutil
import time
from unittest import mock

from fastapi import FastAPI
from fastapi.testclient import TestClient

from app import alerts, config, observability
from app.main import app
from tests.base import HermeticTestCase

WEBHOOK = "http://webhook.invalid/hook"


class AlertsTests(HermeticTestCase):
    def setUp(self):
        super().setUp()
        alerts._reset_for_tests()
        self.addCleanup(alerts._reset_for_tests)
        os.environ["ALERT_WEBHOOK_URL"] = WEBHOOK
        self.sent: list[tuple[str, str]] = []
        p = mock.patch.object(alerts, "_send", side_effect=lambda e, d: self.sent.append((e, d)))
        p.start()
        self.addCleanup(p.stop)

    def drain(self, count: int, timeout: float = 3.0) -> None:
        deadline = time.time() + timeout
        while len(self.sent) < count and time.time() < deadline:
            time.sleep(0.01)
        self.assertEqual(len(self.sent), count, self.sent)

    def test_notify_delivers_once_and_rate_limits_per_event_key(self):
        alerts.notify("disk_low", "900 MB free")
        alerts.notify("disk_low", "901 MB free")   # inside the window: dropped
        alerts.notify("server_error", "GET /api/titles")
        self.drain(2)
        events = [e for e, _ in self.sent]
        self.assertEqual(events, ["disk_low", "server_error"])
        self.assertEqual(self.sent[0][1], "900 MB free")

    def test_first_alert_delivers_when_monotonic_clock_is_below_window(self):
        with mock.patch.object(alerts.time, "monotonic", return_value=42.0):
            alerts.notify("disk_low", "first")
            alerts.notify("disk_low", "duplicate")
            self.drain(1)
        self.assertEqual(self.sent, [("disk_low", "first")])

    def test_without_a_webhook_notify_is_a_noop(self):
        os.environ.pop("ALERT_WEBHOOK_URL", None)
        alerts.notify("disk_low", "x")
        time.sleep(0.05)
        self.assertEqual(self.sent, [])

    def test_details_are_truncated_and_secrets_redacted(self):
        os.environ["ANTHROPIC_API_KEY"] = "superdupersecret"
        alerts.notify("server_error", ("secret=superdupersecret " * 300))
        self.drain(1)
        detail = self.sent[0][1]
        self.assertLessEqual(len(detail), alerts._MAX_DETAIL)
        self.assertNotIn("superdupersecret", detail)
        self.assertIn("[redacted]", detail)

    def test_worker_tick_pings_the_heartbeat_and_alerts_on_low_disk(self):
        os.environ["HEARTBEAT_URL"] = "http://hb.invalid/ping"
        pings: list[str] = []
        with mock.patch.object(alerts.urllib.request, "urlopen",
                               side_effect=lambda url, timeout=None: (pings.append(url), _FakeResponse())[1]), \
                mock.patch.object(shutil, "disk_usage",
                                  return_value=_usage(free_mb=512, total_mb=100_000)):
            alerts.worker_tick()
        self.assertEqual(pings, ["http://hb.invalid/ping"])
        self.drain(1)
        self.assertEqual(self.sent[0][0], "disk_low")

    def test_unhandled_500_triggers_a_server_error_alert(self):
        mini = FastAPI()
        mini.add_middleware(observability.RequestLogMiddleware)

        @mini.get("/boom")
        def boom() -> dict:
            raise RuntimeError("kaboom")

        with TestClient(mini, raise_server_exceptions=False) as client:
            res = client.get("/boom")
        self.assertEqual(res.status_code, 500)
        self.drain(1)
        self.assertEqual(self.sent[0][0], "server_error")
        self.assertIn("GET /boom", self.sent[0][1])

    def test_stripe_webhook_signature_failure_alerts(self):
        with mock.patch.object(config, "hosted_mode", return_value=True), \
                mock.patch.object(config, "stripe_webhook_secret", return_value="whsec_test"):
            with TestClient(app, raise_server_exceptions=False) as client:
                res = client.post("/api/billing/webhook", content=b"{}",
                                  headers={"Stripe-Signature": "t=1,v1=deadbeef"})
        self.assertEqual(res.status_code, 400)
        self.drain(1)
        self.assertEqual(self.sent[0][0], "stripe_webhook_error")

    def test_hosted_healthz_reports_degraded_under_the_disk_floor(self):
        with mock.patch.object(config, "hosted_mode", return_value=True), \
                mock.patch.object(alerts.shutil, "disk_usage",
                                  return_value=_usage(free_mb=100, total_mb=100_000)):
            with TestClient(app) as client:
                low = client.get("/healthz").json()
        self.assertEqual(low["status"], "degraded")
        self.assertEqual(low["disk_free_mb"], 100)
        self.assertEqual(low["disk_total_mb"], 100_000)
        self.assertNotIn("data_dir", low)
        with mock.patch.object(config, "hosted_mode", return_value=True), \
                mock.patch.object(alerts.shutil, "disk_usage",
                                  return_value=_usage(free_mb=50_000, total_mb=100_000)):
            with TestClient(app) as client:
                fine = client.get("/healthz").json()
        self.assertEqual(fine["status"], "ok")
        self.assertEqual(fine["disk_free_mb"], 50_000)


def _usage(free_mb: int, total_mb: int) -> shutil._ntuple_diskusage:
    return shutil._ntuple_diskusage(total_mb * 1024 * 1024, (total_mb - free_mb) * 1024 * 1024,
                                    free_mb * 1024 * 1024)


class _FakeResponse:
    status = 200

    def __enter__(self):
        return self

    def __exit__(self, *args):
        return False

    def close(self):
        pass
