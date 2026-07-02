from __future__ import annotations

import logging
import time

import httpx
from authlib.integrations.starlette_client import OAuth
from fastapi import HTTPException, Request

from .config import settings

logger = logging.getLogger("black_arena.auth")
oauth = OAuth()

_SERVER_SIDE_ENDPOINTS = (
    "token_endpoint",
    "userinfo_endpoint",
    "jwks_uri",
    "revocation_endpoint",
    "introspection_endpoint",
)


def _fetch_metadata(url: str, timeout: float = 120.0) -> dict:
    deadline = time.time() + timeout
    last_err: Exception | None = None
    while time.time() < deadline:
        try:
            resp = httpx.get(url, timeout=5.0)
            resp.raise_for_status()
            return resp.json()
        except Exception as exc:  # noqa: BLE001
            last_err = exc
            logger.warning("Waiting for Keycloak discovery: %s", exc)
            time.sleep(2.0)
    raise RuntimeError(f"Keycloak discovery failed: {url} ({last_err})")


def init_oauth() -> None:
    metadata = _fetch_metadata(settings.realm_internal_discovery)
    public_url = settings.keycloak_url.rstrip("/")
    internal_url = settings.keycloak_internal_url.rstrip("/")
    for key in _SERVER_SIDE_ENDPOINTS:
        val = metadata.get(key)
        if val and public_url in val:
            metadata[key] = val.replace(public_url, internal_url)

    oauth.register(
        name="keycloak",
        client_id=settings.keycloak_client_id,
        client_secret=settings.keycloak_client_secret,
        client_kwargs={"scope": "openid profile email"},
    )
    oauth.keycloak.server_metadata = metadata


def require_user(request: Request) -> dict:
    user = request.session.get("user")
    if not user:
        raise HTTPException(status_code=401, detail="not authenticated")
    return user
