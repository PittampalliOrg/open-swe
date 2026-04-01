"""Tests for the request logging middleware."""

from unittest.mock import patch

from fastapi.testclient import TestClient

from agent.webapp import app

client = TestClient(app)


def test_logging_middleware_logs_request() -> None:
    with patch("agent.middleware.logging.logger") as mock_logger:
        response = client.get("/healthz")
        assert response.status_code == 200
        mock_logger.info.assert_called_once()
        message = mock_logger.info.call_args[0][0]
        assert "GET" in message
        assert "/healthz" in message
        assert "200" in message


def test_logging_middleware_logs_404() -> None:
    with patch("agent.middleware.logging.logger") as mock_logger:
        response = client.get("/nonexistent")
        assert response.status_code == 404
        mock_logger.warning.assert_called_once()
        message = mock_logger.warning.call_args[0][0]
        assert "404" in message


def test_logging_middleware_includes_duration() -> None:
    with patch("agent.middleware.logging.logger") as mock_logger:
        client.get("/healthz")
        message = mock_logger.info.call_args[0][0]
        assert "ms" in message


def test_logging_middleware_passes_response_through() -> None:
    response = client.get("/health")
    assert response.status_code == 200
    assert response.json() == {"status": "healthy"}
