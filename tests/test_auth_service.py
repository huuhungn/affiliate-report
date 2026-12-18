from __future__ import annotations

import pytest

from affiliate_report.accounts import create_account
from affiliate_report.auth import AuthService, AuthSettings
from affiliate_report.db import get_engine, init_db


def service(tmp_path):
    engine = get_engine(f"sqlite:///{(tmp_path / 'auth.db').as_posix()}")
    init_db(engine)
    for account in ("CHIISTORE", "EMLINHNOIY", "THAOBRA"):
        create_account(engine, account)
    return AuthService(engine, AuthSettings()), engine


def test_settings_from_env_refuses_the_removed_oidc_mode(monkeypatch):
    monkeypatch.setenv("AUTH_MODE", "oidc")
    with pytest.raises(ValueError, match="AUTH_MODE"):
        AuthSettings.from_env()
    monkeypatch.setenv("AUTH_MODE", "local")
    assert AuthSettings.from_env() == AuthSettings()


def test_local_owner_sees_every_active_account(tmp_path):
    auth, _ = service(tmp_path)

    principal = auth.local_principal()

    assert principal.email == "local-owner@localhost"
    assert principal.role == "owner"
    assert principal.accounts == ("CHIISTORE", "EMLINHNOIY", "THAOBRA")


@pytest.mark.parametrize(
    ("cookie", "header", "valid"),
    [
        ("token-a", "token-a", True),
        (None, None, False),
        ("token-a", None, False),
        (None, "token-a", False),
        ("token-a", "token-b", False),
        ("", "", False),
    ],
)
def test_csrf_needs_the_cookie_echoed_in_the_header(cookie, header, valid):
    assert AuthService.verify_csrf(cookie, header) is valid


def test_new_csrf_tokens_are_random():
    assert len({AuthService.new_csrf_token() for _ in range(5)}) == 5
