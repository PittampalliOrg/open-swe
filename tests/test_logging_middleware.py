from __future__ import annotations

import logging

from fastapi import FastAPI, HTTPException
from fastapi.testclient import TestClient

from agent.logging_middleware import LoggingMiddleware
from agent.webapp import app as real_app


def _make_app_with_middleware() -> FastAPI:
    """Create a minimal FastAPI app with LoggingMiddleware."""
    test_app = FastAPI()
    test_app.add_middleware(LoggingMiddleware)
    return test_app


def test_logging_middleware_logs_request_info(caplog: logging.LoggerAdapter) -> None:
    test_app = _make_app_with_middleware()

    @test_app.get("/hello")
    async def hello():
        return {"msg": "world"}

    client = TestClient(test_app)
    with caplog.at_level(logging.INFO, logger="agent.logging_middleware"):
        response = client.get("/hello")

    assert response.status_code == 200

    info_records = [
        r
        for r in caplog.records
        if r.name == "agent.logging_middleware" and r.levelno == logging.INFO
    ]
    assert len(info_records) >= 1
    log_message = info_records[0].getMessage()
    assert "GET" in log_message
    assert "/hello" in log_message
    assert "200" in log_message
    assert "ms" in log_message


def test_logging_middleware_logs_warning_for_error_status(caplog: logging.LoggerAdapter) -> None:
    test_app = _make_app_with_middleware()

    @test_app.get("/bad")
    async def bad():
        raise HTTPException(status_code=400, detail="bad request")

    client = TestClient(test_app, raise_server_exceptions=False)
    with caplog.at_level(logging.WARNING, logger="agent.logging_middleware"):
        response = client.get("/bad")

    assert response.status_code == 400

    warning_records = [
        r
        for r in caplog.records
        if r.name == "agent.logging_middleware" and r.levelno == logging.WARNING
    ]
    assert len(warning_records) >= 1
    log_message = warning_records[0].getMessage()
    assert "400" in log_message
    assert "GET" in log_message
    assert "/bad" in log_message


def test_logging_middleware_on_health_endpoint(caplog: logging.LoggerAdapter) -> None:
    client = TestClient(real_app)
    with caplog.at_level(logging.INFO, logger="agent.logging_middleware"):
        response = client.get("/health")

    assert response.status_code == 200

    info_records = [
        r
        for r in caplog.records
        if r.name == "agent.logging_middleware" and r.levelno == logging.INFO
    ]
    assert len(info_records) >= 1
    log_message = info_records[0].getMessage()
    assert "GET" in log_message
    assert "/health" in log_message
    assert "200" in log_message
