from __future__ import annotations

from unittest.mock import MagicMock, patch

import pytest

from agent.tools.web_search import web_search


def test_missing_api_key_returns_error(monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.delenv("EXA_API_KEY", raising=False)
    result = web_search("test query")
    assert result["success"] is False
    assert "EXA_API_KEY" in result["error"]


def test_search_and_contents_called_when_include_contents_true(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    monkeypatch.setenv("EXA_API_KEY", "fake-key")
    mock_client = MagicMock()
    mock_client.search_and_contents.return_value = "search results"

    with patch("agent.tools.web_search.Exa", return_value=mock_client):
        result = web_search("test query", num_results=3, include_contents=True)

    assert result["success"] is True
    assert result["error"] is None
    mock_client.search_and_contents.assert_called_once_with(
        "test query", text=True, num_results=3, type="auto"
    )
    mock_client.search.assert_not_called()


def test_search_called_when_include_contents_false(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    monkeypatch.setenv("EXA_API_KEY", "fake-key")
    mock_client = MagicMock()
    mock_client.search.return_value = "search results"

    with patch("agent.tools.web_search.Exa", return_value=mock_client):
        result = web_search("test query", num_results=2, include_contents=False)

    assert result["success"] is True
    assert result["error"] is None
    mock_client.search.assert_called_once_with("test query", num_results=2, type="auto")
    mock_client.search_and_contents.assert_not_called()


def test_exception_returns_error(monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.setenv("EXA_API_KEY", "fake-key")
    mock_client = MagicMock()
    mock_client.search_and_contents.side_effect = RuntimeError("connection failed")

    with patch("agent.tools.web_search.Exa", return_value=mock_client):
        result = web_search("test query")

    assert result["success"] is False
    assert result["results"] is None
    assert "RuntimeError" in result["error"]
    assert "connection failed" in result["error"]


@pytest.mark.asyncio
async def test_web_search_works_inside_running_event_loop(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    """Verify web_search does not crash when an event loop is already running (issue #1)."""
    monkeypatch.setenv("EXA_API_KEY", "fake-key")
    mock_client = MagicMock()
    mock_client.search_and_contents.return_value = "results"

    with patch("agent.tools.web_search.Exa", return_value=mock_client):
        result = web_search("test query")

    assert result["success"] is True
    assert result["error"] is None
