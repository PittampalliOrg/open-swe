"""E2E validation of native webhook-driven run form and execution flow.

Exercises the complete path from webhook receipt through signature
verification, payload parsing, repo resolution, thread ID generation, and
run creation/queueing for all three integration sources (Linear, GitHub,
Slack) — without requiring live external services.
"""

from __future__ import annotations

import asyncio
import hashlib
import hmac
import json
import time
from typing import Any

from fastapi.testclient import TestClient

from agent import webapp
from agent.utils.slack import verify_slack_signature

# ---------------------------------------------------------------------------
# Shared helpers
# ---------------------------------------------------------------------------

_LINEAR_SECRET = "linear-test-secret"
_GITHUB_SECRET = "github-test-secret"
_SLACK_SECRET = "slack-test-secret"
_SLACK_BOT_USER_ID = "UBOTTEST"


def _linear_signature(body: bytes) -> str:
    return hmac.new(_LINEAR_SECRET.encode(), body, hashlib.sha256).hexdigest()


def _github_signature(body: bytes) -> str:
    return "sha256=" + hmac.new(_GITHUB_SECRET.encode(), body, hashlib.sha256).hexdigest()


def _slack_signature(body: bytes, timestamp: str) -> str:
    base = f"v0:{timestamp}:{body.decode('utf-8')}"
    return "v0=" + hmac.new(
        _SLACK_SECRET.encode(), base.encode("utf-8"), hashlib.sha256
    ).hexdigest()


class _FakeNotFoundError(Exception):
    status_code = 404


class _FakeRunsClient:
    """Captures runs.create / runs.list calls."""

    def __init__(self) -> None:
        self.created: list[dict[str, Any]] = []

    async def create(self, thread_id, assistant_id, **kwargs) -> dict[str, Any]:
        record = {
            "thread_id": thread_id,
            "assistant_id": assistant_id,
            **kwargs,
        }
        self.created.append(record)
        return {"run_id": f"run-{len(self.created)}"}

    async def list(self, thread_id, **kwargs) -> list[dict[str, Any]]:
        return [{"run_id": "run-0"}]


class _FakeThreadsClient:
    def __init__(self) -> None:
        self.updated: list[dict[str, Any]] = []
        self.created_threads: list[dict[str, Any]] = []

    async def get(self, thread_id: str) -> dict[str, Any]:
        raise _FakeNotFoundError("not found")

    async def update(self, thread_id: str, **kwargs) -> None:
        self.updated.append({"thread_id": thread_id, **kwargs})

    async def create(self, **kwargs) -> dict[str, Any]:
        self.created_threads.append(kwargs)
        return {}


class _FakeStoreClient:
    async def get_item(self, namespace, key):
        return None

    async def put_item(self, namespace, key, value):
        pass


class _FakeLangGraphClient:
    def __init__(self) -> None:
        self.runs = _FakeRunsClient()
        self.threads = _FakeThreadsClient()
        self.store = _FakeStoreClient()


# ---------------------------------------------------------------------------
# 1. LINEAR — full webhook → process_linear_issue flow
# ---------------------------------------------------------------------------


class TestLinearNativeRunFlow:
    """Linear: webhook receipt → sig verify → parse → repo resolve → thread id → run create."""

    def _build_payload(self) -> dict[str, Any]:
        return {
            "type": "Comment",
            "action": "create",
            "data": {
                "id": "comment-linear-001",
                "body": "@openswe fix the dashboard",
                "issue": {
                    "id": "issue-lin-42",
                    "identifier": "ENG-42",
                    "title": "Dashboard broken",
                    "url": "https://linear.app/team/issue/ENG-42",
                    "team": {"id": "team-1", "name": "Engineering", "key": "ENG"},
                },
                "user": {"id": "u1", "name": "Alice", "email": "alice@example.com"},
            },
        }

    # -- signature verification ------------------------------------------------

    def test_linear_sig_valid(self) -> None:
        body = b'{"hello":"world"}'
        sig = _linear_signature(body)
        assert webapp.verify_linear_signature(body, sig, _LINEAR_SECRET)

    def test_linear_sig_invalid(self) -> None:
        assert not webapp.verify_linear_signature(b"body", "bad", _LINEAR_SECRET)

    def test_linear_sig_empty_secret(self) -> None:
        assert not webapp.verify_linear_signature(b"body", "anything", "")

    # -- webhook endpoint acceptance -------------------------------------------

    def test_webhook_accepts_comment_create(self, monkeypatch) -> None:
        captured: dict[str, Any] = {}

        async def fake_process(issue_data, repo_config):
            captured["issue"] = issue_data
            captured["repo"] = repo_config

        monkeypatch.setattr(webapp, "process_linear_issue", fake_process)
        monkeypatch.setattr(webapp, "LINEAR_WEBHOOK_SECRET", _LINEAR_SECRET)
        monkeypatch.setattr(webapp, "ALLOWED_GITHUB_ORGS", frozenset())
        monkeypatch.setattr(webapp, "fetch_linear_issue_details", lambda *a, **k: asyncio.sleep(0, result=None))

        payload = self._build_payload()
        body = json.dumps(payload, separators=(",", ":")).encode()
        client = TestClient(webapp.app)
        resp = client.post(
            "/webhooks/linear",
            content=body,
            headers={
                "Linear-Signature": _linear_signature(body),
                "Content-Type": "application/json",
            },
        )

        assert resp.status_code == 200
        data = resp.json()
        assert data["status"] == "accepted"
        assert captured["issue"]["id"] == "issue-lin-42"

    def test_webhook_rejects_bad_signature(self) -> None:
        payload = self._build_payload()
        body = json.dumps(payload).encode()
        client = TestClient(webapp.app)
        resp = client.post(
            "/webhooks/linear",
            content=body,
            headers={
                "Linear-Signature": "bad-sig",
                "Content-Type": "application/json",
            },
        )
        assert resp.status_code == 401

    # -- thread id determinism -------------------------------------------------

    def test_thread_id_deterministic(self) -> None:
        tid1 = webapp.generate_thread_id_from_issue("issue-lin-42")
        tid2 = webapp.generate_thread_id_from_issue("issue-lin-42")
        assert tid1 == tid2
        assert len(tid1) == 36

    def test_thread_id_differs_across_issues(self) -> None:
        assert webapp.generate_thread_id_from_issue("a") != webapp.generate_thread_id_from_issue("b")

    # -- repo resolution from team mapping -------------------------------------

    def test_repo_config_from_team_mapping(self, monkeypatch) -> None:
        monkeypatch.setattr(
            webapp,
            "LINEAR_TEAM_TO_REPO",
            {"Engineering": {"owner": "acme", "name": "eng-repo"}},
        )
        cfg = webapp.get_repo_config_from_team_mapping("Engineering")
        assert cfg == {"owner": "acme", "name": "eng-repo"}

    def test_repo_config_fallback(self, monkeypatch) -> None:
        monkeypatch.setattr(webapp, "LINEAR_TEAM_TO_REPO", {})
        monkeypatch.setattr(webapp, "DEFAULT_REPO_OWNER", "fallback-owner")
        monkeypatch.setattr(webapp, "DEFAULT_REPO_NAME", "fallback-name")
        cfg = webapp.get_repo_config_from_team_mapping("UnknownTeam")
        assert cfg == {"owner": "fallback-owner", "name": "fallback-name"}

    # -- end-to-end: process_linear_issue creates a run ------------------------

    def test_process_linear_issue_creates_run(self, monkeypatch) -> None:
        fake_client = _FakeLangGraphClient()
        monkeypatch.setattr(webapp, "get_client", lambda url: fake_client)
        monkeypatch.setattr(webapp, "is_thread_active", lambda tid: asyncio.sleep(0, result=False))
        monkeypatch.setattr(webapp, "react_to_linear_comment", lambda *a, **k: asyncio.sleep(0, result=True))
        monkeypatch.setattr(webapp, "fetch_linear_issue_details", lambda *a, **k: asyncio.sleep(0, result=None))
        monkeypatch.setattr(webapp, "post_linear_trace_comment", lambda *a, **k: asyncio.sleep(0))

        issue_data = {
            "id": "issue-lin-42",
            "identifier": "ENG-42",
            "title": "Dashboard broken",
            "url": "https://linear.app/team/issue/ENG-42",
            "triggering_comment": "@openswe fix it",
            "triggering_comment_id": "c1",
            "comment_author": {"name": "Alice", "email": "alice@example.com"},
        }
        repo_config = {"owner": "acme", "name": "eng-repo"}

        asyncio.run(webapp.process_linear_issue(issue_data, repo_config))

        assert len(fake_client.runs.created) == 1
        run = fake_client.runs.created[0]
        assert run["thread_id"] == webapp.generate_thread_id_from_issue("issue-lin-42")
        assert run["assistant_id"] == "agent"
        cfg = run["config"]["configurable"]
        assert cfg["source"] == "linear"
        assert cfg["repo"] == repo_config

    # -- end-to-end: process_linear_issue queues when thread is busy -----------

    def test_process_linear_issue_queues_when_busy(self, monkeypatch) -> None:
        fake_client = _FakeLangGraphClient()
        queued: list[dict[str, Any]] = []

        async def fake_queue(thread_id, message_content):
            queued.append({"thread_id": thread_id, "content": message_content})
            return True

        monkeypatch.setattr(webapp, "get_client", lambda url: fake_client)
        monkeypatch.setattr(webapp, "is_thread_active", lambda tid: asyncio.sleep(0, result=True))
        monkeypatch.setattr(webapp, "queue_message_for_thread", fake_queue)
        monkeypatch.setattr(webapp, "react_to_linear_comment", lambda *a, **k: asyncio.sleep(0, result=True))
        monkeypatch.setattr(webapp, "fetch_linear_issue_details", lambda *a, **k: asyncio.sleep(0, result=None))
        monkeypatch.setattr(webapp, "post_linear_trace_comment", lambda *a, **k: asyncio.sleep(0))

        issue_data = {
            "id": "issue-lin-99",
            "identifier": "ENG-99",
            "title": "Busy thread test",
            "triggering_comment": "@openswe help",
            "triggering_comment_id": "c2",
            "comment_author": {"name": "Bob", "email": "bob@example.com"},
        }

        asyncio.run(webapp.process_linear_issue(issue_data, {"owner": "o", "name": "r"}))

        assert len(fake_client.runs.created) == 0
        assert len(queued) == 1
        assert queued[0]["thread_id"] == webapp.generate_thread_id_from_issue("issue-lin-99")


# ---------------------------------------------------------------------------
# 2. GITHUB — full webhook → process_github_issue flow
# ---------------------------------------------------------------------------


class TestGitHubNativeRunFlow:
    """GitHub: webhook receipt → sig verify → parse → repo resolve → thread id → run create."""

    def _issue_comment_payload(self) -> dict[str, Any]:
        return {
            "action": "created",
            "issue": {
                "id": 77777,
                "number": 10,
                "title": "Fix auth bug",
                "body": "The auth flow is broken",
                "html_url": "https://github.com/acme/web/issues/10",
                "user": {"login": "octocat"},
            },
            "comment": {
                "id": 555,
                "body": "@openswe please investigate",
                "user": {"login": "octocat"},
            },
            "repository": {"owner": {"login": "acme"}, "name": "web"},
            "sender": {"login": "octocat", "id": 1},
        }

    # -- signature verification ------------------------------------------------

    def test_github_sig_valid(self) -> None:
        from agent.utils.github_comments import verify_github_signature

        body = b'{"test":true}'
        sig = _github_signature(body)
        assert verify_github_signature(body, sig, secret=_GITHUB_SECRET)

    def test_github_sig_invalid(self) -> None:
        from agent.utils.github_comments import verify_github_signature

        assert not verify_github_signature(b"body", "sha256=wrong", secret=_GITHUB_SECRET)

    # -- webhook endpoint acceptance -------------------------------------------

    def test_webhook_accepts_issue_comment(self, monkeypatch) -> None:
        captured: dict[str, Any] = {}

        async def fake_process(payload, event_type):
            captured["payload"] = payload
            captured["event_type"] = event_type

        monkeypatch.setattr(webapp, "process_github_issue", fake_process)
        monkeypatch.setattr(webapp, "GITHUB_WEBHOOK_SECRET", _GITHUB_SECRET)
        monkeypatch.setattr(webapp, "ALLOWED_GITHUB_ORGS", frozenset())

        payload = self._issue_comment_payload()
        body = json.dumps(payload, separators=(",", ":")).encode()
        client = TestClient(webapp.app)
        resp = client.post(
            "/webhooks/github",
            content=body,
            headers={
                "X-GitHub-Event": "issue_comment",
                "X-Hub-Signature-256": _github_signature(body),
                "Content-Type": "application/json",
            },
        )

        assert resp.status_code == 200
        assert resp.json()["status"] == "accepted"
        assert captured["event_type"] == "issue_comment"

    def test_webhook_rejects_bad_signature(self) -> None:
        payload = self._issue_comment_payload()
        body = json.dumps(payload).encode()
        client = TestClient(webapp.app)
        resp = client.post(
            "/webhooks/github",
            content=body,
            headers={
                "X-GitHub-Event": "issue_comment",
                "X-Hub-Signature-256": "sha256=bad",
                "Content-Type": "application/json",
            },
        )
        assert resp.status_code == 401

    def test_webhook_ignores_no_openswe_tag(self, monkeypatch) -> None:
        monkeypatch.setattr(webapp, "GITHUB_WEBHOOK_SECRET", _GITHUB_SECRET)
        monkeypatch.setattr(webapp, "ALLOWED_GITHUB_ORGS", frozenset())

        payload = self._issue_comment_payload()
        payload["comment"]["body"] = "just a normal comment"
        body = json.dumps(payload, separators=(",", ":")).encode()
        client = TestClient(webapp.app)
        resp = client.post(
            "/webhooks/github",
            content=body,
            headers={
                "X-GitHub-Event": "issue_comment",
                "X-Hub-Signature-256": _github_signature(body),
                "Content-Type": "application/json",
            },
        )
        assert resp.status_code == 200
        assert resp.json()["status"] == "ignored"

    # -- thread id determinism -------------------------------------------------

    def test_thread_id_deterministic(self) -> None:
        tid1 = webapp.generate_thread_id_from_github_issue("77777")
        tid2 = webapp.generate_thread_id_from_github_issue("77777")
        assert tid1 == tid2 and len(tid1) == 36

    # -- repo resolution from webhook payload ----------------------------------

    def test_repo_resolved_from_payload(self) -> None:
        payload = self._issue_comment_payload()
        repo = payload["repository"]
        config = {
            "owner": repo["owner"]["login"],
            "name": repo["name"],
        }
        assert config == {"owner": "acme", "name": "web"}

    # -- end-to-end: process_github_issue creates a run ------------------------

    def test_process_github_issue_creates_run(self, monkeypatch) -> None:
        fake_client = _FakeLangGraphClient()

        async def fake_resolve_token(thread_id, email):
            return "gh-token-123"

        monkeypatch.setattr(webapp, "get_client", lambda url: fake_client)
        monkeypatch.setattr(webapp, "_get_or_resolve_thread_github_token", fake_resolve_token)
        monkeypatch.setattr(webapp, "get_github_app_installation_token", lambda: asyncio.sleep(0, result=None))
        monkeypatch.setattr(webapp, "_thread_exists", lambda tid: asyncio.sleep(0, result=False))
        monkeypatch.setattr(webapp, "is_thread_active", lambda tid: asyncio.sleep(0, result=False))
        monkeypatch.setattr(webapp, "react_to_github_comment", lambda *a, **k: asyncio.sleep(0, result=True))
        monkeypatch.setattr(webapp, "fetch_issue_comments", lambda *a, **k: asyncio.sleep(0, result=[]))
        monkeypatch.setattr(webapp, "GITHUB_USER_EMAIL_MAP", {"octocat": "octocat@test.com"})

        payload = self._issue_comment_payload()
        asyncio.run(webapp.process_github_issue(payload, "issue_comment"))

        assert len(fake_client.runs.created) == 1
        run = fake_client.runs.created[0]
        assert run["thread_id"] == webapp.generate_thread_id_from_github_issue("77777")
        cfg = run["config"]["configurable"]
        assert cfg["source"] == "github"
        assert cfg["repo"] == {"owner": "acme", "name": "web"}
        assert cfg["github_login"] == "octocat"

    # -- end-to-end: process_github_issue queues when busy ---------------------

    def test_process_github_issue_queues_when_busy(self, monkeypatch) -> None:
        fake_client = _FakeLangGraphClient()
        queued: list[dict[str, Any]] = []

        async def fake_queue(thread_id, message_content):
            queued.append({"thread_id": thread_id, "content": message_content})
            return True

        monkeypatch.setattr(webapp, "get_client", lambda url: fake_client)
        monkeypatch.setattr(webapp, "_get_or_resolve_thread_github_token", lambda *a: asyncio.sleep(0, result="tk"))
        monkeypatch.setattr(webapp, "get_github_app_installation_token", lambda: asyncio.sleep(0, result=None))
        monkeypatch.setattr(webapp, "_thread_exists", lambda tid: asyncio.sleep(0, result=True))
        monkeypatch.setattr(webapp, "is_thread_active", lambda tid: asyncio.sleep(0, result=True))
        monkeypatch.setattr(webapp, "react_to_github_comment", lambda *a, **k: asyncio.sleep(0, result=True))
        monkeypatch.setattr(webapp, "queue_message_for_thread", fake_queue)
        monkeypatch.setattr(webapp, "GITHUB_USER_EMAIL_MAP", {"octocat": "octocat@test.com"})

        payload = self._issue_comment_payload()
        asyncio.run(webapp.process_github_issue(payload, "issue_comment"))

        assert len(fake_client.runs.created) == 0
        assert len(queued) == 1
        expected_tid = webapp.generate_thread_id_from_github_issue("77777")
        assert queued[0]["thread_id"] == expected_tid


# ---------------------------------------------------------------------------
# 3. SLACK — full webhook → process_slack_mention flow
# ---------------------------------------------------------------------------


class TestSlackNativeRunFlow:
    """Slack: webhook receipt → sig verify → parse → repo resolve → thread id → run create."""

    def _app_mention_payload(self) -> dict[str, Any]:
        return {
            "type": "event_callback",
            "event": {
                "type": "app_mention",
                "channel": "C_TEST_CHAN",
                "ts": "1700000001.000001",
                "thread_ts": "1700000000.000000",
                "user": "UUSER1",
                "text": f"<@{_SLACK_BOT_USER_ID}> deploy to staging repo:acme/backend",
            },
        }

    # -- signature verification ------------------------------------------------

    def test_slack_sig_valid(self) -> None:
        body = b'{"payload":"value"}'
        ts = str(int(time.time()))
        sig = _slack_signature(body, ts)
        assert verify_slack_signature(body, ts, sig, _SLACK_SECRET)

    def test_slack_sig_invalid(self) -> None:
        ts = str(int(time.time()))
        assert not verify_slack_signature(b"body", ts, "v0=bad", _SLACK_SECRET)

    def test_slack_sig_empty_secret(self) -> None:
        ts = str(int(time.time()))
        assert not verify_slack_signature(b"body", ts, "v0=anything", "")

    # -- url_verification challenge --------------------------------------------

    def test_url_verification(self, monkeypatch) -> None:
        monkeypatch.setattr(webapp, "SLACK_SIGNING_SECRET", _SLACK_SECRET)
        payload = {"type": "url_verification", "challenge": "abc123"}
        body = json.dumps(payload, separators=(",", ":")).encode()
        ts = str(int(time.time()))
        sig = _slack_signature(body, ts)

        client = TestClient(webapp.app)
        resp = client.post(
            "/webhooks/slack",
            content=body,
            headers={
                "X-Slack-Signature": sig,
                "X-Slack-Request-Timestamp": ts,
                "Content-Type": "application/json",
            },
        )

        assert resp.status_code == 200
        assert resp.json()["challenge"] == "abc123"

    # -- webhook endpoint acceptance -------------------------------------------

    def test_webhook_accepts_app_mention(self, monkeypatch) -> None:
        captured: dict[str, Any] = {}

        async def fake_process(event_data, repo_config):
            captured["event"] = event_data
            captured["repo"] = repo_config

        async def fake_get_slack_repo_config(text, channel_id, thread_ts):
            return {"owner": "acme", "name": "backend"}

        monkeypatch.setattr(webapp, "process_slack_mention", fake_process)
        monkeypatch.setattr(webapp, "get_slack_repo_config", fake_get_slack_repo_config)
        monkeypatch.setattr(webapp, "SLACK_SIGNING_SECRET", _SLACK_SECRET)
        monkeypatch.setattr(webapp, "SLACK_BOT_USER_ID", _SLACK_BOT_USER_ID)
        monkeypatch.setattr(webapp, "ALLOWED_GITHUB_ORGS", frozenset())

        payload = self._app_mention_payload()
        body = json.dumps(payload, separators=(",", ":")).encode()
        ts = str(int(time.time()))
        sig = _slack_signature(body, ts)

        client = TestClient(webapp.app)
        resp = client.post(
            "/webhooks/slack",
            content=body,
            headers={
                "X-Slack-Signature": sig,
                "X-Slack-Request-Timestamp": ts,
                "Content-Type": "application/json",
            },
        )

        assert resp.status_code == 200
        assert resp.json()["status"] == "accepted"
        assert captured["event"]["channel_id"] == "C_TEST_CHAN"
        assert captured["repo"] == {"owner": "acme", "name": "backend"}

    def test_webhook_rejects_bad_signature(self) -> None:
        payload = self._app_mention_payload()
        body = json.dumps(payload).encode()
        ts = str(int(time.time()))
        client = TestClient(webapp.app)
        resp = client.post(
            "/webhooks/slack",
            content=body,
            headers={
                "X-Slack-Signature": "v0=bad",
                "X-Slack-Request-Timestamp": ts,
                "Content-Type": "application/json",
            },
        )
        assert resp.status_code == 401

    # -- thread id determinism -------------------------------------------------

    def test_thread_id_deterministic(self) -> None:
        tid1 = webapp.generate_thread_id_from_slack_thread("C_TEST_CHAN", "1700000000.000000")
        tid2 = webapp.generate_thread_id_from_slack_thread("C_TEST_CHAN", "1700000000.000000")
        assert tid1 == tid2 and len(tid1) == 36

    def test_thread_id_differs_across_threads(self) -> None:
        a = webapp.generate_thread_id_from_slack_thread("C1", "1.0")
        b = webapp.generate_thread_id_from_slack_thread("C1", "2.0")
        assert a != b

    # -- repo resolution from message text -------------------------------------

    def test_repo_from_text(self) -> None:
        from agent.utils.repo import extract_repo_from_text

        result = extract_repo_from_text("deploy repo:acme/backend now")
        assert result == {"owner": "acme", "name": "backend"}

    def test_repo_from_github_url(self) -> None:
        from agent.utils.repo import extract_repo_from_text

        result = extract_repo_from_text("see https://github.com/acme/frontend/issues/1")
        assert result == {"owner": "acme", "name": "frontend"}

    # -- end-to-end: process_slack_mention creates a run -----------------------

    def test_process_slack_mention_creates_run(self, monkeypatch) -> None:
        fake_client = _FakeLangGraphClient()

        monkeypatch.setattr(webapp, "get_client", lambda url: fake_client)
        monkeypatch.setattr(webapp, "is_thread_active", lambda tid: asyncio.sleep(0, result=False))
        monkeypatch.setattr(webapp, "add_slack_reaction", lambda *a, **k: asyncio.sleep(0, result=True))
        monkeypatch.setattr(webapp, "get_slack_user_info", lambda uid: asyncio.sleep(0, result={
            "profile": {"email": "user@test.com", "display_name": "TestUser"},
        }))
        monkeypatch.setattr(webapp, "fetch_slack_thread_messages", lambda *a: asyncio.sleep(0, result=[]))
        monkeypatch.setattr(webapp, "get_slack_user_names", lambda ids: asyncio.sleep(0, result={}))
        monkeypatch.setattr(webapp, "post_slack_trace_reply", lambda *a, **k: asyncio.sleep(0))
        monkeypatch.setattr(webapp, "SLACK_BOT_USER_ID", _SLACK_BOT_USER_ID)
        monkeypatch.setattr(webapp, "SLACK_BOT_USERNAME", "openswe")

        event_data = {
            "channel_id": "C_TEST_CHAN",
            "thread_ts": "1700000000.000000",
            "event_ts": "1700000001.000001",
            "user_id": "UUSER1",
            "text": f"<@{_SLACK_BOT_USER_ID}> deploy to staging",
            "bot_user_id": _SLACK_BOT_USER_ID,
        }
        repo_config = {"owner": "acme", "name": "backend"}

        asyncio.run(webapp.process_slack_mention(event_data, repo_config))

        assert len(fake_client.runs.created) == 1
        run = fake_client.runs.created[0]
        expected_tid = webapp.generate_thread_id_from_slack_thread(
            "C_TEST_CHAN", "1700000000.000000"
        )
        assert run["thread_id"] == expected_tid
        cfg = run["config"]["configurable"]
        assert cfg["source"] == "slack"
        assert cfg["repo"] == repo_config
        assert cfg["slack_thread"]["channel_id"] == "C_TEST_CHAN"

    # -- end-to-end: process_slack_mention queues when busy --------------------

    def test_process_slack_mention_queues_when_busy(self, monkeypatch) -> None:
        fake_client = _FakeLangGraphClient()
        queued: list[dict[str, Any]] = []

        async def fake_queue(thread_id, message_content):
            queued.append({"thread_id": thread_id, "content": message_content})
            return True

        monkeypatch.setattr(webapp, "get_client", lambda url: fake_client)
        monkeypatch.setattr(webapp, "is_thread_active", lambda tid: asyncio.sleep(0, result=True))
        monkeypatch.setattr(webapp, "queue_message_for_thread", fake_queue)
        monkeypatch.setattr(webapp, "add_slack_reaction", lambda *a, **k: asyncio.sleep(0, result=True))
        monkeypatch.setattr(webapp, "get_slack_user_info", lambda uid: asyncio.sleep(0, result={
            "profile": {"email": "user@test.com", "display_name": "TestUser"},
        }))
        monkeypatch.setattr(webapp, "fetch_slack_thread_messages", lambda *a: asyncio.sleep(0, result=[]))
        monkeypatch.setattr(webapp, "get_slack_user_names", lambda ids: asyncio.sleep(0, result={}))
        monkeypatch.setattr(webapp, "SLACK_BOT_USER_ID", _SLACK_BOT_USER_ID)
        monkeypatch.setattr(webapp, "SLACK_BOT_USERNAME", "openswe")

        event_data = {
            "channel_id": "C_TEST_CHAN",
            "thread_ts": "1700000000.000000",
            "event_ts": "1700000001.000001",
            "user_id": "UUSER1",
            "text": f"<@{_SLACK_BOT_USER_ID}> help",
            "bot_user_id": _SLACK_BOT_USER_ID,
        }

        asyncio.run(webapp.process_slack_mention(event_data, {"owner": "o", "name": "r"}))

        assert len(fake_client.runs.created) == 0
        assert len(queued) == 1
        expected_tid = webapp.generate_thread_id_from_slack_thread(
            "C_TEST_CHAN", "1700000000.000000"
        )
        assert queued[0]["thread_id"] == expected_tid


# ---------------------------------------------------------------------------
# 4. Cross-source: org allow-list, prompt construction
# ---------------------------------------------------------------------------


class TestCrossCuttingConcerns:
    """Shared logic that applies across all integration sources."""

    def test_org_allowlist_blocks_disallowed_org(self, monkeypatch) -> None:
        monkeypatch.setattr(webapp, "ALLOWED_GITHUB_ORGS", frozenset(["acme"]))
        assert webapp._is_repo_org_allowed({"owner": "acme", "name": "x"})
        assert not webapp._is_repo_org_allowed({"owner": "evil-corp", "name": "x"})

    def test_org_allowlist_allows_all_when_empty(self, monkeypatch) -> None:
        monkeypatch.setattr(webapp, "ALLOWED_GITHUB_ORGS", frozenset())
        assert webapp._is_repo_org_allowed({"owner": "anyone", "name": "anything"})

    def test_github_issue_prompt_contains_key_fields(self) -> None:
        prompt = webapp.build_github_issue_prompt(
            {"owner": "acme", "name": "web"},
            10,
            "77777",
            "Auth bug",
            "Login fails on Safari",
            [],
            github_login="octocat",
        )
        assert "acme/web" in prompt
        assert "Auth bug" in prompt
        assert "Login fails on Safari" in prompt
        assert "#10" in prompt
        assert "github_comment" in prompt

    def test_linear_thread_id_format_is_uuid_like(self) -> None:
        tid = webapp.generate_thread_id_from_issue("abc")
        parts = tid.split("-")
        assert len(parts) == 5
        assert [len(p) for p in parts] == [8, 4, 4, 4, 12]

    def test_github_thread_id_format_is_uuid_like(self) -> None:
        tid = webapp.generate_thread_id_from_github_issue("123")
        parts = tid.split("-")
        assert len(parts) == 5
        assert [len(p) for p in parts] == [8, 4, 4, 4, 12]

    def test_slack_thread_id_is_valid_uuid(self) -> None:
        import uuid

        tid = webapp.generate_thread_id_from_slack_thread("C1", "1.0")
        parsed = uuid.UUID(tid)
        assert str(parsed) == tid
