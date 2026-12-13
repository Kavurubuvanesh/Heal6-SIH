from typing import Optional, Dict, Any
from fastapi import Header, HTTPException, status
from fastapi.concurrency import run_in_threadpool
from app.core.security import (
    decode_access_token,
    is_token_jti_revoked_sync,
    is_issued_before_cutoff,
)


def _patient_session_valid_sync(uid: int, payload: Optional[Dict[str, Any]] = None) -> bool:
    """
    Confirms the authenticated patient account exists (not deleted), token jti has not been
    logged out/revoked, and token was NOT issued before a password reset invalidation cutoff.
    """
    try:
        if payload and is_token_jti_revoked_sync(payload):
            return False
        from app.db.patient_db import fetchone
        row = fetchone(
            "SELECT id, auth_provider, tokens_invalidated_before FROM users WHERE id = ? LIMIT 1",
            (uid,),
        )
        if not row:
            return False
        if (row["auth_provider"] or "").strip().lower() == "doctor":
            return False
        inv_before = row["tokens_invalidated_before"] if "tokens_invalidated_before" in row.keys() else ""
        if payload and inv_before and is_issued_before_cutoff(payload, str(inv_before)):
            return False
        return True
    except Exception:
        return False


def _patient_account_exists_sync(uid: int) -> bool:
    """Backwards-compatible alias confirming patient account exists."""
    return _patient_session_valid_sync(uid, None)


async def get_current_patient_id(authorization: Optional[str] = Header(default=None)) -> int:
    """
    Validates Bearer token for authenticated mobile patient sessions.
    Rejects clinician tokens, media tokens, scoped web tokens, revoked tokens,
    post-password-reset stale tokens, and deleted accounts.
    """
    if not authorization:
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="Authorization header is required."
        )

    parts = authorization.split(' ', 1)
    if len(parts) != 2 or parts[0].lower() != 'bearer':
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="Invalid authorization header format. Expected 'Bearer <token>'."
        )

    token = parts[1].strip()
    payload = decode_access_token(token)
    if not payload or payload.get("typ") == "media" or payload.get("role") == "web_patient":
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="Invalid or expired patient access token."
        )

    sub = payload.get("sub")
    if not sub:
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="Subject claim missing from token."
        )

    try:
        uid = int(sub)
    except ValueError:
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="Invalid patient identifier in token."
        )

    valid = await run_in_threadpool(_patient_session_valid_sync, uid, payload)
    if not valid:
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="Account session has been revoked or deleted. Please sign in again."
        )
    return uid


async def get_optional_patient_id(authorization: Optional[str] = Header(default=None)) -> Optional[int]:
    """
    Validates Bearer token if provided for mobile patient sessions.
    Returns None if unauthenticated, deleted, revoked, or if a non-mobile token is presented.
    """
    if not authorization:
        return None

    parts = authorization.split(' ', 1)
    if len(parts) != 2 or parts[0].lower() != 'bearer':
        return None

    token = parts[1].strip()
    payload = decode_access_token(token)
    if not payload or payload.get("typ") == "media" or payload.get("role") == "web_patient":
        return None

    sub = payload.get("sub")
    if not sub:
        return None

    try:
        uid = int(sub)
    except ValueError:
        return None

    valid = await run_in_threadpool(_patient_session_valid_sync, uid, payload)
    return uid if valid else None


async def get_optional_web_patient_scope(authorization: Optional[str] = Header(default=None)) -> Optional[Dict[str, Any]]:
    """Extracts scoped Patient Web session claims if a non-revoked web_patient JWT is provided."""
    if not authorization:
        return None
    parts = authorization.split(' ', 1)
    if len(parts) != 2 or parts[0].lower() != 'bearer':
        return None
    payload = decode_access_token(parts[1].strip())
    if not payload or payload.get("role") != "web_patient":
        return None
    revoked = await run_in_threadpool(is_token_jti_revoked_sync, payload)
    if revoked:
        return None
    pid = str(payload.get("patient_id") or "").strip()
    return {"patient_id": pid} if pid else None
