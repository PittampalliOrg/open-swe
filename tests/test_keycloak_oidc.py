from __future__ import annotations

import asyncio
from unittest.mock import AsyncMock, patch

import httpx
import pytest

from agent.utils import keycloak_oidc


def _configure_keycloak(monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.setattr(keycloak_oidc, "KEYCLOAK_URL", "https://kc.example.com")
    monkeypatch.setattr(keycloak_oidc, "KEYCLOAK_REALM", "myrealm")
    monkeypatch.setattr(keycloak_oidc, "KEYCLOAK_CLIENT_ID", "my-client")
    monkeypatch.setattr(keycloak_oidc, "KEYCLOAK_CLIENT_SECRET", "secret")


def test_is_keycloak_configured_false_by_default() -> None:
    assert keycloak_oidc.is_keycloak_configured() is False


def test_is_keycloak_configured_true_when_env_set(monkeypatch: pytest.MonkeyPatch) -> None:
    _configure_keycloak(monkeypatch)
    assert keycloak_oidc.is_keycloak_configured() is True


def test_is_keycloak_configured_false_when_partial(monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.setattr(keycloak_oidc, "KEYCLOAK_URL", "https://kc.example.com")
    monkeypatch.setattr(keycloak_oidc, "KEYCLOAK_REALM", "")
    monkeypatch.setattr(keycloak_oidc, "KEYCLOAK_CLIENT_ID", "my-client")
    monkeypatch.setattr(keycloak_oidc, "KEYCLOAK_CLIENT_SECRET", "secret")
    assert keycloak_oidc.is_keycloak_configured() is False


def test_token_endpoint(monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.setattr(keycloak_oidc, "KEYCLOAK_URL", "https://kc.example.com/")
    monkeypatch.setattr(keycloak_oidc, "KEYCLOAK_REALM", "myrealm")
    assert keycloak_oidc._token_endpoint() == (
        "https://kc.example.com/realms/myrealm/protocol/openid-connect/token"
    )


def test_token_endpoint_no_trailing_slash(monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.setattr(keycloak_oidc, "KEYCLOAK_URL", "https://kc.example.com")
    monkeypatch.setattr(keycloak_oidc, "KEYCLOAK_REALM", "testrealm")
    assert keycloak_oidc._token_endpoint() == (
        "https://kc.example.com/realms/testrealm/protocol/openid-connect/token"
    )


def test_exchange_returns_error_when_not_configured(monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.setattr(keycloak_oidc, "KEYCLOAK_URL", "")
    result = asyncio.run(keycloak_oidc.exchange_keycloak_token_for_github("user@test.com"))
    assert "error" in result
    assert "not configured" in result["error"]


def test_exchange_success(monkeypatch: pytest.MonkeyPatch) -> None:
    _configure_keycloak(monkeypatch)

    mock_response = httpx.Response(
        200,
        json={"access_token": "ghp_fake_github_token"},
        request=httpx.Request(
            "POST", "https://kc.example.com/realms/myrealm/protocol/openid-connect/token"
        ),
    )
    mock_post = AsyncMock(return_value=mock_response)

    with patch("agent.utils.keycloak_oidc.httpx.AsyncClient") as mock_client_cls:
        mock_client_cls.return_value.__aenter__ = AsyncMock(return_value=AsyncMock(post=mock_post))
        mock_client_cls.return_value.__aexit__ = AsyncMock(return_value=False)

        result = asyncio.run(keycloak_oidc.exchange_keycloak_token_for_github("user@test.com"))

    assert result == {"token": "ghp_fake_github_token"}
    mock_post.assert_called_once()
    call_kwargs = mock_post.call_args
    assert call_kwargs[1]["data"]["grant_type"] == "urn:ietf:params:oauth:grant-type:token-exchange"
    assert call_kwargs[1]["data"]["subject_token"] == "user@test.com"
    assert call_kwargs[1]["data"]["requested_issuer"] == "github"


def test_exchange_400_not_linked_returns_auth_url(monkeypatch: pytest.MonkeyPatch) -> None:
    _configure_keycloak(monkeypatch)

    mock_response = httpx.Response(
        400,
        json={
            "error": "invalid_grant",
            "error_description": "User is not linked to identity provider github",
        },
        headers={"content-type": "application/json"},
        request=httpx.Request(
            "POST", "https://kc.example.com/realms/myrealm/protocol/openid-connect/token"
        ),
    )
    mock_post = AsyncMock(return_value=mock_response)

    with patch("agent.utils.keycloak_oidc.httpx.AsyncClient") as mock_client_cls:
        mock_client_cls.return_value.__aenter__ = AsyncMock(return_value=AsyncMock(post=mock_post))
        mock_client_cls.return_value.__aexit__ = AsyncMock(return_value=False)

        result = asyncio.run(keycloak_oidc.exchange_keycloak_token_for_github("user@test.com"))

    assert "auth_url" in result
    assert "linked-accounts" in result["auth_url"]
    assert "myrealm" in result["auth_url"]


def test_exchange_400_generic_error(monkeypatch: pytest.MonkeyPatch) -> None:
    _configure_keycloak(monkeypatch)

    mock_response = httpx.Response(
        400,
        json={
            "error": "invalid_request",
            "error_description": "Something went wrong",
        },
        headers={"content-type": "application/json"},
        request=httpx.Request(
            "POST", "https://kc.example.com/realms/myrealm/protocol/openid-connect/token"
        ),
    )
    mock_post = AsyncMock(return_value=mock_response)

    with patch("agent.utils.keycloak_oidc.httpx.AsyncClient") as mock_client_cls:
        mock_client_cls.return_value.__aenter__ = AsyncMock(return_value=AsyncMock(post=mock_post))
        mock_client_cls.return_value.__aexit__ = AsyncMock(return_value=False)

        result = asyncio.run(keycloak_oidc.exchange_keycloak_token_for_github("user@test.com"))

    assert result == {"error": "Something went wrong"}


def test_exchange_400_non_json_body(monkeypatch: pytest.MonkeyPatch) -> None:
    _configure_keycloak(monkeypatch)

    mock_response = httpx.Response(
        400,
        text="Bad Request",
        headers={"content-type": "text/plain"},
        request=httpx.Request(
            "POST", "https://kc.example.com/realms/myrealm/protocol/openid-connect/token"
        ),
    )
    mock_post = AsyncMock(return_value=mock_response)

    with patch("agent.utils.keycloak_oidc.httpx.AsyncClient") as mock_client_cls:
        mock_client_cls.return_value.__aenter__ = AsyncMock(return_value=AsyncMock(post=mock_post))
        mock_client_cls.return_value.__aexit__ = AsyncMock(return_value=False)

        result = asyncio.run(keycloak_oidc.exchange_keycloak_token_for_github("user@test.com"))

    assert result == {"error": "Token exchange failed"}


def test_exchange_500_server_error(monkeypatch: pytest.MonkeyPatch) -> None:
    _configure_keycloak(monkeypatch)

    mock_response = httpx.Response(
        500,
        text="Internal Server Error",
        request=httpx.Request(
            "POST", "https://kc.example.com/realms/myrealm/protocol/openid-connect/token"
        ),
    )
    mock_post = AsyncMock(return_value=mock_response)

    with patch("agent.utils.keycloak_oidc.httpx.AsyncClient") as mock_client_cls:
        mock_client_cls.return_value.__aenter__ = AsyncMock(return_value=AsyncMock(post=mock_post))
        mock_client_cls.return_value.__aexit__ = AsyncMock(return_value=False)

        result = asyncio.run(keycloak_oidc.exchange_keycloak_token_for_github("user@test.com"))

    assert "error" in result
    assert "500" in result["error"]


def test_exchange_http_error(monkeypatch: pytest.MonkeyPatch) -> None:
    _configure_keycloak(monkeypatch)

    mock_post = AsyncMock(side_effect=httpx.ConnectError("Connection refused"))

    with patch("agent.utils.keycloak_oidc.httpx.AsyncClient") as mock_client_cls:
        mock_client_cls.return_value.__aenter__ = AsyncMock(return_value=AsyncMock(post=mock_post))
        mock_client_cls.return_value.__aexit__ = AsyncMock(return_value=False)

        result = asyncio.run(keycloak_oidc.exchange_keycloak_token_for_github("user@test.com"))

    assert "error" in result
    assert "HTTP error" in result["error"]


def test_exchange_200_missing_access_token(monkeypatch: pytest.MonkeyPatch) -> None:
    _configure_keycloak(monkeypatch)

    mock_response = httpx.Response(
        200,
        json={"token_type": "bearer"},
        request=httpx.Request(
            "POST", "https://kc.example.com/realms/myrealm/protocol/openid-connect/token"
        ),
    )
    mock_post = AsyncMock(return_value=mock_response)

    with patch("agent.utils.keycloak_oidc.httpx.AsyncClient") as mock_client_cls:
        mock_client_cls.return_value.__aenter__ = AsyncMock(return_value=AsyncMock(post=mock_post))
        mock_client_cls.return_value.__aexit__ = AsyncMock(return_value=False)

        result = asyncio.run(keycloak_oidc.exchange_keycloak_token_for_github("user@test.com"))

    assert result == {"error": "No access_token in Keycloak response"}
