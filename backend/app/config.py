from __future__ import annotations

import os


class Settings:
    def __init__(self) -> None:
        self.keycloak_url = os.getenv("KEYCLOAK_URL", "http://localhost:8180")
        self.keycloak_internal_url = os.getenv(
            "KEYCLOAK_INTERNAL_URL", "http://localhost:8180")
        self.keycloak_realm = os.getenv("KEYCLOAK_REALM", "game")
        self.keycloak_client_id = os.getenv("KEYCLOAK_CLIENT_ID", "game-client")
        self.keycloak_client_secret = os.getenv(
            "KEYCLOAK_CLIENT_SECRET", "game-client-secret")
        self.client_base_url = os.getenv("CLIENT_BASE_URL", "http://localhost:8100")
        self.session_secret = os.getenv("SESSION_SECRET", "dev-session-secret")

    @property
    def redirect_uri(self) -> str:
        return f"{self.client_base_url}/callback"

    @property
    def post_logout_uri(self) -> str:
        return f"{self.client_base_url}/"

    @property
    def realm_internal_discovery(self) -> str:
        return (
            f"{self.keycloak_internal_url}/realms/{self.keycloak_realm}"
            f"/.well-known/openid-configuration"
        )


settings = Settings()
