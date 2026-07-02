from __future__ import annotations

from urllib.parse import urlencode

from authlib.integrations.starlette_client import OAuthError
from fastapi import APIRouter, Depends, Request
from fastapi.responses import RedirectResponse

from ..auth import oauth, require_user
from ..config import settings

router = APIRouter()


@router.get("/login")
async def login(request: Request):
    return await oauth.keycloak.authorize_redirect(request, settings.redirect_uri)


@router.get("/callback")
async def callback(request: Request):
    try:
        token = await oauth.keycloak.authorize_access_token(request)
    except OAuthError as exc:
        return RedirectResponse(url=f"/?auth_error={exc.error}")

    userinfo = token.get("userinfo") or {}
    sub = userinfo.get("sub")
    name = userinfo.get("name") or userinfo.get("preferred_username") or sub
    request.session["user"] = {
        "sub": sub,
        "name": name,
        "email": userinfo.get("email"),
    }
    if token.get("id_token"):
        request.session["id_token"] = token["id_token"]
    return RedirectResponse(url="/")


@router.get("/logout")
async def logout(request: Request):
    request.session.pop("user", None)
    id_token = request.session.pop("id_token", None)
    end_session = (oauth.keycloak.server_metadata or {}).get("end_session_endpoint")
    if not end_session:
        return RedirectResponse(url="/")
    params = {"post_logout_redirect_uri": settings.post_logout_uri}
    if id_token:
        params["id_token_hint"] = id_token
    return RedirectResponse(url=f"{end_session}?{urlencode(params)}")


@router.get("/api/me")
def me(user: dict = Depends(require_user)):
    return {"user": user}
