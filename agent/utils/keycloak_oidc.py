"""Keycloak OIDC authentication provider for GitHub token resolution."""

from __future__ import annotations

import logging
import os
from typing import Any

import httpx

logger = logging.getLogger(__name__)

KEYCLOAK_URL = os.environ.get("KEYCLOAK_URL", "")
KEYCLOAK_REALM = os.environ.get("KEYCLOAK_REALM", "")
KEYCLOAK_CLIENT_ID = os.environ.get("KEYCLOAK_CLIENT_ID", "")
KEYCLOAK_CLIENT_SECRET = os.environ.get("KEYCLOAK_CLIENT_SECRET", "")


def is_keycloak_configured() -> bool:
    """Return True if all required Keycloak OIDC env vars are set."""
    return bool(KEYCLOAK_URL and KEYCLOAK_REALM and KEYCLOAK_CLIENT_ID and KEYCLOAK_CLIENT_SECRET)


def _token_endpoint() -> str:
    base = KEYCLOAK_URL.rstrip("/")
    return f"{base}/realms/{KEYCLOAK_REALM}/protocol/openid-connect/token"


async def exchange_keycloak_token_for_github(email: str) -> dict[str, Any]:
    """Exchange a Keycloak client-credentials token for a GitHub access token.

    Uses the Keycloak token-exchange grant to obtain a GitHub identity-provider
    token on behalf of the user identified by *email*.

    Returns:
        Dict with ``{"token": str}`` on success, ``{"auth_url": str}`` if the
        user must authenticate interactively, or ``{"error": str}`` on failure.
    """
    if not is_keycloak_configured():
        return {"error": "Keycloak OIDC is not configured"}

    token_url = _token_endpoint()

    async with httpx.AsyncClient(timeout=30) as client:
        try:
            token_resp = await client.post(
                token_url,
                data={
                    "grant_type": "urn:ietf:params:oauth:grant-type:token-exchange",
                    "client_id": KEYCLOAK_CLIENT_ID,
                    "client_secret": KEYCLOAK_CLIENT_SECRET,
                    "requested_token_type": "urn:ietf:params:oauth:token-type:access_token",
                    "requested_issuer": "github",
                    "subject_token_type": "urn:ietf:params:oauth:token-type:access_token",
                    "subject_token": email,
                },
            )
        except httpx.HTTPError as exc:
            logger.error("Keycloak token exchange HTTP error: %s", exc)
            return {"error": f"Keycloak HTTP error: {exc}"}

        if token_resp.status_code == 400:
            body = (
                token_resp.json()
                if token_resp.headers.get("content-type", "").startswith("application/json")
                else {}
            )
            error_desc = body.get("error_description", "")
            if "not linked" in error_desc.lower() or "identity provider" in error_desc.lower():
                link_url = (
                    f"{KEYCLOAK_URL.rstrip('/')}/realms/{KEYCLOAK_REALM}"
                    f"/account/#/security/linked-accounts"
                )
                return {"auth_url": link_url}
            logger.warning("Keycloak token exchange failed (400): %s", body)
            return {"error": error_desc or "Token exchange failed"}

        if token_resp.status_code != 200:
            logger.error(
                "Keycloak token exchange failed: status=%s body=%s",
                token_resp.status_code,
                token_resp.text[:300],
            )
            return {"error": f"Keycloak returned status {token_resp.status_code}"}

        data = token_resp.json()
        access_token = data.get("access_token")
        if access_token:
            return {"token": access_token}

        return {"error": "No access_token in Keycloak response"}
