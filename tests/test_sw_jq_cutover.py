"""End-to-end tests for the SW jq expression cutover paths.

Verifies the Keycloak OIDC cutover in auth resolution, the diagnosis-loop
prevention in ensure_no_empty_msg, and the logging middleware integration.
"""

from __future__ import annotations

import asyncio
import hashlib
import hmac
import json
import logging
from unittest.mock import AsyncMock, MagicMock

import pytest
from fastapi.testclient import TestClient
from langchain_core.messages import AIMessage, HumanMessage, ToolMessage

from agent.middleware.ensure_no_empty_msg import (
    MAX_DIAGNOSIS_ATTEMPTS,
    count_consecutive_diagnosis_messages,
    ensure_no_empty_msg,
)
from agent.utils import auth as auth_module
from agent.webapp import app as webapp_app


class TestResolveGithubTokenKeycloakCutover:
    """Verify Keycloak-first resolution in resolve_github_token_from_email."""

    def test_returns_token_from_keycloak_when_configured(
        self, monkeypatch: pytest.MonkeyPatch
    ) -> None:
        monkeypatch.setattr(auth_module, "is_keycloak_configured", lambda: True)

        async def fake_exchange(email: str) -> dict:
            return {"token": "ghp_keycloak_token"}

        monkeypatch.setattr(auth_module, "exchange_keycloak_token_for_github", fake_exchange)

        result = asyncio.run(auth_module.resolve_github_token_from_email("user@test.com"))
        assert result == {"token": "ghp_keycloak_token"}

    def test_returns_auth_url_from_keycloak(self, monkeypatch: pytest.MonkeyPatch) -> None:
        monkeypatch.setattr(auth_module, "is_keycloak_configured", lambda: True)

        async def fake_exchange(email: str) -> dict:
            return {"auth_url": "https://kc.example.com/link-accounts"}

        monkeypatch.setattr(auth_module, "exchange_keycloak_token_for_github", fake_exchange)

        result = asyncio.run(auth_module.resolve_github_token_from_email("user@test.com"))
        assert result == {"auth_url": "https://kc.example.com/link-accounts"}

    def test_falls_back_to_langsmith_when_keycloak_fails(
        self, monkeypatch: pytest.MonkeyPatch
    ) -> None:
        monkeypatch.setattr(auth_module, "is_keycloak_configured", lambda: True)

        async def fake_exchange(email: str) -> dict:
            return {"error": "Keycloak HTTP error: connection refused"}

        monkeypatch.setattr(auth_module, "exchange_keycloak_token_for_github", fake_exchange)

        async def fake_get_ls_user(email: str) -> dict:
            return {"ls_user_id": None, "tenant_id": None}

        monkeypatch.setattr(auth_module, "get_ls_user_id_from_email", fake_get_ls_user)

        result = asyncio.run(auth_module.resolve_github_token_from_email("user@test.com"))
        assert result["error"] == "no_ls_user"

    def test_skips_keycloak_when_not_configured(self, monkeypatch: pytest.MonkeyPatch) -> None:
        monkeypatch.setattr(auth_module, "is_keycloak_configured", lambda: False)
        exchange_called = False

        async def fake_exchange(email: str) -> dict:
            nonlocal exchange_called
            exchange_called = True
            return {"token": "should-not-be-called"}

        monkeypatch.setattr(auth_module, "exchange_keycloak_token_for_github", fake_exchange)

        async def fake_get_ls_user(email: str) -> dict:
            return {"ls_user_id": "ls123", "tenant_id": "t456"}

        monkeypatch.setattr(auth_module, "get_ls_user_id_from_email", fake_get_ls_user)

        async def fake_get_github_token(ls_user_id: str, tenant_id: str) -> dict:
            return {"token": "ghp_langsmith_token"}

        monkeypatch.setattr(auth_module, "get_github_token_for_user", fake_get_github_token)

        result = asyncio.run(auth_module.resolve_github_token_from_email("user@test.com"))
        assert exchange_called is False
        assert result == {"token": "ghp_langsmith_token"}

    def test_keycloak_error_then_langsmith_success(self, monkeypatch: pytest.MonkeyPatch) -> None:
        monkeypatch.setattr(auth_module, "is_keycloak_configured", lambda: True)

        async def fake_exchange(email: str) -> dict:
            return {"error": "timeout"}

        monkeypatch.setattr(auth_module, "exchange_keycloak_token_for_github", fake_exchange)

        async def fake_get_ls_user(email: str) -> dict:
            return {"ls_user_id": "ls123", "tenant_id": "t456"}

        monkeypatch.setattr(auth_module, "get_ls_user_id_from_email", fake_get_ls_user)

        async def fake_get_github_token(ls_user_id: str, tenant_id: str) -> dict:
            return {"token": "ghp_ls_fallback"}

        monkeypatch.setattr(auth_module, "get_github_token_for_user", fake_get_github_token)

        result = asyncio.run(auth_module.resolve_github_token_from_email("user@test.com"))
        assert result == {"token": "ghp_ls_fallback"}


class TestBotTokenOnlyModeKeycloakOverride:
    def test_returns_false_when_keycloak_configured(self, monkeypatch: pytest.MonkeyPatch) -> None:
        monkeypatch.setattr(auth_module, "LANGSMITH_API_KEY", "some-key")
        monkeypatch.setattr(auth_module, "X_SERVICE_AUTH_JWT_SECRET", "")
        monkeypatch.setattr(auth_module, "USER_ID_API_KEY_MAP", "")
        monkeypatch.setattr(auth_module, "is_keycloak_configured", lambda: True)
        assert auth_module.is_bot_token_only_mode() is False

    def test_returns_true_when_keycloak_not_configured(
        self, monkeypatch: pytest.MonkeyPatch
    ) -> None:
        monkeypatch.setattr(auth_module, "LANGSMITH_API_KEY", "some-key")
        monkeypatch.setattr(auth_module, "X_SERVICE_AUTH_JWT_SECRET", "")
        monkeypatch.setattr(auth_module, "USER_ID_API_KEY_MAP", "")
        monkeypatch.setattr(auth_module, "is_keycloak_configured", lambda: False)
        assert auth_module.is_bot_token_only_mode() is True


class TestDiagnosisLoopEndToEnd:
    """Verify the diagnosis loop cutover stops injection after MAX_DIAGNOSIS_ATTEMPTS."""

    def _make_runtime(self) -> MagicMock:
        return MagicMock()

    def test_alternating_no_op_and_confirming_stops_at_threshold(self) -> None:
        msgs: list = [HumanMessage(content="fix it")]
        for i in range(MAX_DIAGNOSIS_ATTEMPTS):
            if i % 2 == 0:
                msgs.append(AIMessage(content=""))
                msgs.append(ToolMessage(content="noop", tool_call_id=str(i), name="no_op"))
            else:
                msgs.append(AIMessage(content="done"))
                msgs.append(
                    ToolMessage(
                        content="confirm", tool_call_id=str(i), name="confirming_completion"
                    )
                )
        msgs.append(AIMessage(content=""))
        state = {"messages": msgs}
        result = ensure_no_empty_msg.after_model(state, self._make_runtime())
        assert result is None

    def test_first_empty_message_injects_no_op(self) -> None:
        state = {
            "messages": [
                HumanMessage(content="do something"),
                AIMessage(content=""),
            ]
        }
        result = ensure_no_empty_msg.after_model(state, self._make_runtime())
        assert result is not None
        assert result["messages"][0].tool_calls[0]["name"] == "no_op"

    def test_content_without_tool_calls_injects_confirming(self) -> None:
        state = {
            "messages": [
                HumanMessage(content="do something"),
                AIMessage(content="I think I'm done"),
            ]
        }
        result = ensure_no_empty_msg.after_model(state, self._make_runtime())
        assert result is not None
        assert result["messages"][0].tool_calls[0]["name"] == "confirming_completion"

    def test_count_resets_after_non_diagnosis_tool(self) -> None:
        msgs: list = [HumanMessage(content="fix it")]
        for i in range(MAX_DIAGNOSIS_ATTEMPTS):
            msgs.append(AIMessage(content=""))
            msgs.append(ToolMessage(content="noop", tool_call_id=str(i), name="no_op"))
        msgs.append(AIMessage(content="running tool"))
        msgs.append(ToolMessage(content="bash output", tool_call_id="real", name="bash"))
        msgs.append(AIMessage(content="I think I'm done"))
        state = {"messages": msgs}
        result = ensure_no_empty_msg.after_model(state, self._make_runtime())
        assert result is not None
        assert result["messages"][0].tool_calls[0]["name"] == "confirming_completion"

    def test_confirming_completion_loop_stops(self) -> None:
        msgs: list = [HumanMessage(content="do something")]
        for i in range(MAX_DIAGNOSIS_ATTEMPTS):
            msgs.append(AIMessage(content="I'm done"))
            msgs.append(
                ToolMessage(
                    content="confirm",
                    tool_call_id=str(i),
                    name="confirming_completion",
                ),
            )
        msgs.append(AIMessage(content="I'm really done"))
        state = {"messages": msgs}
        result = ensure_no_empty_msg.after_model(state, self._make_runtime())
        assert result is None

    def test_count_consecutive_diagnosis_skips_ai_messages(self) -> None:
        msgs = [
            HumanMessage(content="go"),
            AIMessage(content=""),
            ToolMessage(content="noop", tool_call_id="1", name="no_op"),
            AIMessage(content="thinking"),
            AIMessage(content="still thinking"),
            ToolMessage(content="confirm", tool_call_id="2", name="confirming_completion"),
        ]
        assert count_consecutive_diagnosis_messages(msgs) == 2

    def test_count_zero_when_no_diagnosis(self) -> None:
        msgs = [
            HumanMessage(content="go"),
            AIMessage(content="done"),
        ]
        assert count_consecutive_diagnosis_messages(msgs) == 0


class TestLoggingMiddlewareEndToEnd:
    def test_health_endpoint_logged(self, caplog: pytest.LogCaptureFixture) -> None:
        client = TestClient(webapp_app)
        with caplog.at_level(logging.INFO, logger="agent.logging_middleware"):
            response = client.get("/health")
        assert response.status_code == 200
        assert response.json() == {"status": "healthy"}
        log_messages = [
            r.getMessage() for r in caplog.records if r.name == "agent.logging_middleware"
        ]
        assert any("/health" in msg and "200" in msg for msg in log_messages)


_TEST_WEBHOOK_SECRET = "test-secret-for-webhook"


def _sign_github(body: bytes, secret: str = _TEST_WEBHOOK_SECRET) -> str:
    sig = hmac.new(secret.encode(), body, hashlib.sha256).hexdigest()
    return f"sha256={sig}"


def _sign_linear(body: bytes, secret: str = _TEST_WEBHOOK_SECRET) -> str:
    return hmac.new(secret.encode(), body, hashlib.sha256).hexdigest()


class TestWebhookJsonExtraction:
    """Verify webhook payloads are correctly parsed through nested .get() chains."""

    def test_github_issue_comment_extraction(self, monkeypatch: pytest.MonkeyPatch) -> None:
        from agent import webapp

        captured: dict = {}

        async def fake_process(payload: dict, event_type: str) -> None:
            captured["issue_id"] = payload["issue"]["id"]
            captured["comment_body"] = payload["comment"]["body"]
            captured["repo_owner"] = payload["repository"]["owner"]["login"]
            captured["repo_name"] = payload["repository"]["name"]
            captured["event_type"] = event_type

        monkeypatch.setattr(webapp, "process_github_issue", fake_process)
        monkeypatch.setattr(webapp, "GITHUB_WEBHOOK_SECRET", _TEST_WEBHOOK_SECRET)

        payload = {
            "issue": {"id": 54321, "number": 7, "title": "Test issue"},
            "comment": {"body": "@openswe please fix"},
            "repository": {"owner": {"login": "test-org"}, "name": "test-repo"},
            "sender": {"login": "testuser"},
        }
        body = json.dumps(payload, separators=(",", ":")).encode()
        client = TestClient(webapp.app)
        response = client.post(
            "/webhooks/github",
            content=body,
            headers={
                "X-GitHub-Event": "issue_comment",
                "X-Hub-Signature-256": _sign_github(body),
                "Content-Type": "application/json",
            },
        )
        assert response.status_code == 200
        assert response.json()["status"] == "accepted"
        assert captured["issue_id"] == 54321
        assert captured["comment_body"] == "@openswe please fix"
        assert captured["repo_owner"] == "test-org"
        assert captured["repo_name"] == "test-repo"
        assert captured["event_type"] == "issue_comment"

    def test_github_issue_opened_extraction(self, monkeypatch: pytest.MonkeyPatch) -> None:
        from agent import webapp

        captured: dict = {}

        async def fake_process(payload: dict, event_type: str) -> None:
            captured["title"] = payload["issue"]["title"]
            captured["body"] = payload["issue"]["body"]

        monkeypatch.setattr(webapp, "process_github_issue", fake_process)
        monkeypatch.setattr(webapp, "GITHUB_WEBHOOK_SECRET", _TEST_WEBHOOK_SECRET)

        payload = {
            "action": "opened",
            "issue": {
                "id": 99999,
                "number": 1,
                "title": "@openswe Fix the bug",
                "body": "Description of the bug",
            },
            "repository": {"owner": {"login": "myorg"}, "name": "myrepo"},
            "sender": {"login": "dev"},
        }
        body = json.dumps(payload, separators=(",", ":")).encode()
        client = TestClient(webapp.app)
        response = client.post(
            "/webhooks/github",
            content=body,
            headers={
                "X-GitHub-Event": "issues",
                "X-Hub-Signature-256": _sign_github(body),
                "Content-Type": "application/json",
            },
        )
        assert response.status_code == 200
        assert captured["title"] == "@openswe Fix the bug"
        assert captured["body"] == "Description of the bug"

    def test_linear_webhook_comment_extraction(self, monkeypatch: pytest.MonkeyPatch) -> None:
        from agent import webapp

        captured: dict = {}

        async def fake_process(issue_data: dict, repo_config: dict) -> None:
            captured["issue_id"] = issue_data["id"]
            captured["triggering_comment"] = issue_data["triggering_comment"]
            captured["repo"] = repo_config

        monkeypatch.setattr(webapp, "process_linear_issue", fake_process)
        monkeypatch.setattr(webapp, "LINEAR_WEBHOOK_SECRET", _TEST_WEBHOOK_SECRET)
        monkeypatch.setattr(
            webapp,
            "fetch_linear_issue_details",
            AsyncMock(
                return_value={
                    "id": "lin-123",
                    "identifier": "ENG-42",
                    "title": "Test Linear Issue",
                    "team": {"name": "Engineering", "key": "ENG"},
                }
            ),
        )

        payload = {
            "type": "Comment",
            "action": "create",
            "data": {
                "id": "comment-1",
                "body": "@openswe please look into this",
                "issue": {
                    "id": "lin-123",
                    "identifier": "ENG-42",
                    "title": "Test Linear Issue",
                },
                "user": {
                    "id": "user-1",
                    "name": "Tester",
                    "email": "tester@test.com",
                },
            },
        }
        body = json.dumps(payload, separators=(",", ":")).encode()
        client = TestClient(webapp.app)
        response = client.post(
            "/webhooks/linear",
            content=body,
            headers={
                "Linear-Signature": _sign_linear(body),
                "Content-Type": "application/json",
            },
        )
        assert response.status_code == 200
        assert response.json()["status"] == "accepted"
        assert captured["issue_id"] == "lin-123"
        assert captured["triggering_comment"] == "@openswe please look into this"

    def test_github_webhook_rejects_invalid_signature(self) -> None:
        from agent import webapp

        client = TestClient(webapp.app, raise_server_exceptions=False)
        body = json.dumps({"issue": {}}).encode()
        response = client.post(
            "/webhooks/github",
            content=body,
            headers={
                "X-GitHub-Event": "issue_comment",
                "X-Hub-Signature-256": "sha256=invalid",
                "Content-Type": "application/json",
            },
        )
        assert response.status_code == 401

    def test_github_webhook_ignores_unsupported_event(
        self, monkeypatch: pytest.MonkeyPatch
    ) -> None:
        from agent import webapp

        monkeypatch.setattr(webapp, "GITHUB_WEBHOOK_SECRET", _TEST_WEBHOOK_SECRET)
        payload = {"action": "created"}
        body = json.dumps(payload, separators=(",", ":")).encode()
        client = TestClient(webapp.app)
        response = client.post(
            "/webhooks/github",
            content=body,
            headers={
                "X-GitHub-Event": "star",
                "X-Hub-Signature-256": _sign_github(body),
                "Content-Type": "application/json",
            },
        )
        assert response.status_code == 200
        assert response.json()["status"] == "ignored"

    def test_linear_webhook_ignores_non_comment_events(
        self, monkeypatch: pytest.MonkeyPatch
    ) -> None:
        from agent import webapp

        monkeypatch.setattr(webapp, "LINEAR_WEBHOOK_SECRET", _TEST_WEBHOOK_SECRET)
        payload = {"type": "Issue", "action": "create", "data": {}}
        body = json.dumps(payload, separators=(",", ":")).encode()
        client = TestClient(webapp.app)
        response = client.post(
            "/webhooks/linear",
            content=body,
            headers={
                "Linear-Signature": _sign_linear(body),
                "Content-Type": "application/json",
            },
        )
        assert response.status_code == 200
        assert response.json()["status"] == "ignored"

    def test_linear_webhook_ignores_bot_comments(self, monkeypatch: pytest.MonkeyPatch) -> None:
        from agent import webapp

        monkeypatch.setattr(webapp, "LINEAR_WEBHOOK_SECRET", _TEST_WEBHOOK_SECRET)
        payload = {
            "type": "Comment",
            "action": "create",
            "data": {
                "id": "c1",
                "body": "@openswe fix this",
                "botActor": {"id": "bot-1"},
                "issue": {"id": "i1"},
            },
        }
        body = json.dumps(payload, separators=(",", ":")).encode()
        client = TestClient(webapp.app)
        response = client.post(
            "/webhooks/linear",
            content=body,
            headers={
                "Linear-Signature": _sign_linear(body),
                "Content-Type": "application/json",
            },
        )
        assert response.status_code == 200
        assert response.json()["reason"] == "Comment is from a bot"

    def test_github_pr_comment_routes_to_pr_handler(self, monkeypatch: pytest.MonkeyPatch) -> None:
        from agent import webapp

        captured: dict = {}

        async def fake_process_pr(payload: dict, event_type: str) -> None:
            captured["event_type"] = event_type

        monkeypatch.setattr(webapp, "process_github_pr_comment", fake_process_pr)
        monkeypatch.setattr(webapp, "GITHUB_WEBHOOK_SECRET", _TEST_WEBHOOK_SECRET)

        payload = {
            "issue": {
                "id": 123,
                "number": 10,
                "title": "PR title",
                "pull_request": {
                    "url": "https://api.github.com/repos/o/r/pulls/10",
                },
            },
            "comment": {"body": "@openswe review this"},
            "repository": {"owner": {"login": "myorg"}, "name": "myrepo"},
            "sender": {"login": "dev"},
        }
        body = json.dumps(payload, separators=(",", ":")).encode()
        client = TestClient(webapp.app)
        response = client.post(
            "/webhooks/github",
            content=body,
            headers={
                "X-GitHub-Event": "issue_comment",
                "X-Hub-Signature-256": _sign_github(body),
                "Content-Type": "application/json",
            },
        )
        assert response.status_code == 200
        assert response.json()["status"] == "accepted"
        assert captured["event_type"] == "issue_comment"

    def test_github_issue_org_allowlist_blocks_unknown_org(
        self, monkeypatch: pytest.MonkeyPatch
    ) -> None:
        from agent import webapp

        monkeypatch.setattr(webapp, "GITHUB_WEBHOOK_SECRET", _TEST_WEBHOOK_SECRET)
        monkeypatch.setattr(webapp, "ALLOWED_GITHUB_ORGS", frozenset(["allowed-org"]))

        payload = {
            "action": "opened",
            "issue": {
                "id": 1,
                "number": 1,
                "title": "@openswe test",
                "body": "",
            },
            "repository": {"owner": {"login": "blocked-org"}, "name": "repo"},
            "sender": {"login": "dev"},
        }
        body = json.dumps(payload, separators=(",", ":")).encode()
        client = TestClient(webapp.app)
        response = client.post(
            "/webhooks/github",
            content=body,
            headers={
                "X-GitHub-Event": "issues",
                "X-Hub-Signature-256": _sign_github(body),
                "Content-Type": "application/json",
            },
        )
        assert response.status_code == 200
        assert response.json()["status"] == "ignored"
        assert "allowlist" in response.json()["reason"]
