"""Verify the Phoenix project hierarchy after single-project routing push.

Tests that get_repo_config_from_team_mapping correctly resolves repos through
every branch of the team → project → default fallback hierarchy, and that the
Linear webhook passes project context end-to-end.
"""

from __future__ import annotations

import json
from unittest.mock import AsyncMock, patch

import pytest

from agent.utils.linear_team_repo_map import LINEAR_TEAM_TO_REPO
from agent.webapp import get_repo_config_from_team_mapping


class TestDirectTeamMapping:
    """Teams with flat owner/name (no projects or default)."""

    def test_flat_team_returns_owner_and_name(self) -> None:
        result = get_repo_config_from_team_mapping("Brace's test workspace")
        assert result == {"owner": "langchain-ai", "name": "open-swe"}

    def test_flat_team_ignores_project_name(self) -> None:
        result = get_repo_config_from_team_mapping("Brace's test workspace", "anything")
        assert result == {"owner": "langchain-ai", "name": "open-swe"}


class TestProjectsWithDefault:
    """Teams that have both a projects dict and a default fallback."""

    def test_known_project_returns_project_config(self) -> None:
        result = get_repo_config_from_team_mapping("Yogesh-dev", "open-swe-v3-test")
        assert result == {"owner": "aran-yogesh", "name": "nimedge"}

    def test_second_project_returns_correct_config(self) -> None:
        result = get_repo_config_from_team_mapping("Yogesh-dev", "open-swe-dev-test")
        assert result == {"owner": "aran-yogesh", "name": "TalkBack"}

    def test_unknown_project_falls_back_to_default(self) -> None:
        result = get_repo_config_from_team_mapping("Yogesh-dev", "nonexistent-project")
        assert result == {"owner": "aran-yogesh", "name": "TalkBack"}

    def test_empty_project_falls_back_to_default(self) -> None:
        result = get_repo_config_from_team_mapping("Yogesh-dev", "")
        assert result == {"owner": "aran-yogesh", "name": "TalkBack"}

    def test_no_project_arg_falls_back_to_default(self) -> None:
        result = get_repo_config_from_team_mapping("Yogesh-dev")
        assert result == {"owner": "aran-yogesh", "name": "TalkBack"}


class TestProjectsWithoutDefault:
    """Teams that have a projects dict but no default."""

    def test_known_project_returns_config(self) -> None:
        result = get_repo_config_from_team_mapping("LangChain OSS", "deepagents")
        assert result == {"owner": "langchain-ai", "name": "deepagents"}

    def test_second_known_project(self) -> None:
        result = get_repo_config_from_team_mapping("LangChain OSS", "langchain")
        assert result == {"owner": "langchain-ai", "name": "langchain"}

    def test_unknown_project_falls_back_to_global_default(self) -> None:
        result = get_repo_config_from_team_mapping("LangChain OSS", "nonexistent")
        assert "owner" in result
        assert "name" in result

    def test_empty_project_falls_back_to_global_default(self) -> None:
        result = get_repo_config_from_team_mapping("LangChain OSS", "")
        assert "owner" in result
        assert "name" in result


class TestDefaultOnly:
    """Teams that only have a default entry (no projects, no direct owner/name)."""

    def test_default_only_team_returns_default(self) -> None:
        result = get_repo_config_from_team_mapping("Docs")
        assert result == {"owner": "langchain-ai", "name": "docs"}

    def test_default_only_ignores_project_name(self) -> None:
        result = get_repo_config_from_team_mapping("Docs", "some-project")
        assert result == {"owner": "langchain-ai", "name": "docs"}

    def test_open_swe_team_default(self) -> None:
        result = get_repo_config_from_team_mapping("Open SWE")
        assert result == {"owner": "langchain-ai", "name": "open-swe"}

    def test_langsmith_deployment_default(self) -> None:
        result = get_repo_config_from_team_mapping("LangSmith Deployment")
        assert result == {"owner": "langchain-ai", "name": "langgraph-api"}


class TestAppliedAIProjectRouting:
    """Applied AI team has projects and a default."""

    def test_gtm_engineering_project(self) -> None:
        result = get_repo_config_from_team_mapping("Applied AI", "GTM Engineering")
        assert result == {"owner": "langchain-ai", "name": "ai-sdr"}

    def test_no_project_falls_to_default(self) -> None:
        result = get_repo_config_from_team_mapping("Applied AI")
        assert result == {"owner": "langchain-ai", "name": "ai-sdr"}

    def test_unknown_project_falls_to_default(self) -> None:
        result = get_repo_config_from_team_mapping("Applied AI", "unknown")
        assert result == {"owner": "langchain-ai", "name": "ai-sdr"}


class TestGlobalFallback:
    """Unknown teams return the global DEFAULT_REPO fallback."""

    def test_unknown_team_returns_fallback(self) -> None:
        result = get_repo_config_from_team_mapping("Nonexistent Team")
        assert "owner" in result
        assert "name" in result

    def test_empty_team_returns_fallback(self) -> None:
        result = get_repo_config_from_team_mapping("")
        assert "owner" in result
        assert "name" in result

    def test_none_coerced_returns_fallback(self) -> None:
        result = get_repo_config_from_team_mapping("")
        assert isinstance(result, dict)
        assert result["owner"]
        assert result["name"]


class TestHierarchyConsistency:
    """Every team in LINEAR_TEAM_TO_REPO resolves to a valid config."""

    @pytest.mark.parametrize("team_name", list(LINEAR_TEAM_TO_REPO.keys()))
    def test_all_teams_resolve_to_valid_config(self, team_name: str) -> None:
        result = get_repo_config_from_team_mapping(team_name)
        assert isinstance(result, dict)
        assert "owner" in result
        assert "name" in result
        assert result["owner"]
        assert result["name"]

    @pytest.mark.parametrize("team_name", list(LINEAR_TEAM_TO_REPO.keys()))
    def test_all_teams_with_empty_project_resolve(self, team_name: str) -> None:
        result = get_repo_config_from_team_mapping(team_name, "")
        assert isinstance(result, dict)
        assert "owner" in result and "name" in result

    def test_all_project_entries_resolve(self) -> None:
        for team_name, config in LINEAR_TEAM_TO_REPO.items():
            if "projects" in config:
                for project_name in config["projects"]:
                    result = get_repo_config_from_team_mapping(team_name, project_name)
                    expected = config["projects"][project_name]
                    assert result == expected, (
                        f"{team_name}/{project_name}: expected {expected}, got {result}"
                    )


_TEST_WEBHOOK_SECRET = "test-secret-phoenix"


class TestLinearWebhookProjectRouting:
    """End-to-end: Linear webhook extracts project from issue and routes correctly."""

    @pytest.mark.asyncio
    async def test_webhook_routes_via_project_in_full_issue(self) -> None:
        from agent import webapp

        payload = {
            "type": "Comment",
            "action": "create",
            "data": {
                "id": "c-100",
                "body": "@openswe fix the flaky test",
                "issue": {"id": "issue-200", "title": "Flaky test"},
                "user": {"id": "u1", "name": "Dev", "email": "dev@co.com"},
            },
        }
        body = json.dumps(payload, separators=(",", ":")).encode()

        with (
            patch("agent.webapp.verify_linear_signature", return_value=True),
            patch(
                "agent.webapp.fetch_linear_issue_details",
                new_callable=AsyncMock,
                return_value={
                    "id": "issue-200",
                    "identifier": "YD-10",
                    "title": "Flaky test",
                    "team": {"id": "t1", "name": "Yogesh-dev", "key": "YD"},
                    "project": {"id": "p1", "name": "open-swe-v3-test"},
                    "comments": {"nodes": []},
                },
            ),
            patch("agent.webapp._is_repo_org_allowed", return_value=True),
        ):
            mock_request = AsyncMock()
            mock_request.body.return_value = body
            mock_request.headers = {"Linear-Signature": "valid"}
            bg_tasks = AsyncMock()

            result = await webapp.linear_webhook(mock_request, bg_tasks)
            assert result["status"] == "accepted"
            assert "aran-yogesh/nimedge" in result["message"]

            call_args = bg_tasks.add_task.call_args
            repo_config = call_args[0][2]
            assert repo_config == {"owner": "aran-yogesh", "name": "nimedge"}

    @pytest.mark.asyncio
    async def test_webhook_falls_to_team_default_when_project_not_in_map(self) -> None:
        from agent import webapp

        payload = {
            "type": "Comment",
            "action": "create",
            "data": {
                "id": "c-101",
                "body": "@openswe deploy it",
                "issue": {"id": "issue-201", "title": "Deploy"},
                "user": {"id": "u1", "name": "Dev", "email": "dev@co.com"},
            },
        }
        body = json.dumps(payload, separators=(",", ":")).encode()

        with (
            patch("agent.webapp.verify_linear_signature", return_value=True),
            patch(
                "agent.webapp.fetch_linear_issue_details",
                new_callable=AsyncMock,
                return_value={
                    "id": "issue-201",
                    "identifier": "YD-11",
                    "title": "Deploy",
                    "team": {"id": "t1", "name": "Yogesh-dev", "key": "YD"},
                    "project": {"id": "p99", "name": "unmapped-project"},
                    "comments": {"nodes": []},
                },
            ),
            patch("agent.webapp._is_repo_org_allowed", return_value=True),
        ):
            mock_request = AsyncMock()
            mock_request.body.return_value = body
            mock_request.headers = {"Linear-Signature": "valid"}
            bg_tasks = AsyncMock()

            result = await webapp.linear_webhook(mock_request, bg_tasks)
            assert result["status"] == "accepted"
            assert "aran-yogesh/TalkBack" in result["message"]

    @pytest.mark.asyncio
    async def test_webhook_no_project_on_issue_uses_team_default(self) -> None:
        from agent import webapp

        payload = {
            "type": "Comment",
            "action": "create",
            "data": {
                "id": "c-102",
                "body": "@openswe check logs",
                "issue": {"id": "issue-202", "title": "Check logs"},
                "user": {"id": "u1", "name": "Dev", "email": "dev@co.com"},
            },
        }
        body = json.dumps(payload, separators=(",", ":")).encode()

        with (
            patch("agent.webapp.verify_linear_signature", return_value=True),
            patch(
                "agent.webapp.fetch_linear_issue_details",
                new_callable=AsyncMock,
                return_value={
                    "id": "issue-202",
                    "identifier": "OS-5",
                    "title": "Check logs",
                    "team": {"id": "t2", "name": "Open SWE", "key": "OS"},
                    "project": None,
                    "comments": {"nodes": []},
                },
            ),
            patch("agent.webapp._is_repo_org_allowed", return_value=True),
        ):
            mock_request = AsyncMock()
            mock_request.body.return_value = body
            mock_request.headers = {"Linear-Signature": "valid"}
            bg_tasks = AsyncMock()

            result = await webapp.linear_webhook(mock_request, bg_tasks)
            assert result["status"] == "accepted"
            assert "langchain-ai/open-swe" in result["message"]

    @pytest.mark.asyncio
    async def test_webhook_comment_repo_overrides_project_routing(self) -> None:
        from agent import webapp

        payload = {
            "type": "Comment",
            "action": "create",
            "data": {
                "id": "c-103",
                "body": "@openswe fix repo:override-org/override-repo",
                "issue": {"id": "issue-203", "title": "Override test"},
                "user": {"id": "u1", "name": "Dev", "email": "dev@co.com"},
            },
        }
        body = json.dumps(payload, separators=(",", ":")).encode()

        with (
            patch("agent.webapp.verify_linear_signature", return_value=True),
            patch(
                "agent.webapp.fetch_linear_issue_details",
                new_callable=AsyncMock,
                return_value={
                    "id": "issue-203",
                    "identifier": "YD-12",
                    "title": "Override test",
                    "team": {"id": "t1", "name": "Yogesh-dev", "key": "YD"},
                    "project": {"id": "p1", "name": "open-swe-v3-test"},
                    "comments": {"nodes": []},
                },
            ),
            patch("agent.webapp._is_repo_org_allowed", return_value=True),
        ):
            mock_request = AsyncMock()
            mock_request.body.return_value = body
            mock_request.headers = {"Linear-Signature": "valid"}
            bg_tasks = AsyncMock()

            result = await webapp.linear_webhook(mock_request, bg_tasks)
            assert result["status"] == "accepted"
            assert "override-org/override-repo" in result["message"]

            call_args = bg_tasks.add_task.call_args
            repo_config = call_args[0][2]
            assert repo_config == {"owner": "override-org", "name": "override-repo"}

    @pytest.mark.asyncio
    async def test_webhook_single_project_team_routes_correctly(self) -> None:
        """A team with only one project entry still routes through that project."""
        from agent import webapp

        payload = {
            "type": "Comment",
            "action": "create",
            "data": {
                "id": "c-104",
                "body": "@openswe review the GTM pipeline",
                "issue": {"id": "issue-204", "title": "GTM pipeline"},
                "user": {"id": "u1", "name": "Dev", "email": "dev@co.com"},
            },
        }
        body = json.dumps(payload, separators=(",", ":")).encode()

        with (
            patch("agent.webapp.verify_linear_signature", return_value=True),
            patch(
                "agent.webapp.fetch_linear_issue_details",
                new_callable=AsyncMock,
                return_value={
                    "id": "issue-204",
                    "identifier": "AA-1",
                    "title": "GTM pipeline",
                    "team": {"id": "t3", "name": "Applied AI", "key": "AA"},
                    "project": {"id": "p5", "name": "GTM Engineering"},
                    "comments": {"nodes": []},
                },
            ),
            patch("agent.webapp._is_repo_org_allowed", return_value=True),
        ):
            mock_request = AsyncMock()
            mock_request.body.return_value = body
            mock_request.headers = {"Linear-Signature": "valid"}
            bg_tasks = AsyncMock()

            result = await webapp.linear_webhook(mock_request, bg_tasks)
            assert result["status"] == "accepted"
            assert "langchain-ai/ai-sdr" in result["message"]
