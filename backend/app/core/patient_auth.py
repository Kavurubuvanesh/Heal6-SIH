from typing import Optional, Dict, Any
from fastapi import Header, HTTPException, status
from fastapi.concurrency import run_in_threadpool
from app.core.security import decode_access_token


def _patient_account_exists_sync(uid: int) -> bool:
    """Confirms the authenticated patient account has not been deleted (immediate JWT revocation on account deletion)."""
    try:
        from app.db.patient_db import fetchone
        row = fetchone(
            "SELECT id, auth_provider FROM users WHERE id = ? LIMIT 1",
            (uid,),
        )
        if not row:
            return False
        if (row["auth_provider"] or "").strip().lower() == "doctor":
            return False
        return True
    except Exception:
        return False


async def get_current_patient_id(authorization: Optional[str] = Header(default=None)) -> int:
    """
    Validates Bearer token for authenticated mobile patient sessions.
    Rejects clinician tokens, media tokens, scoped web tokens, and deleted accounts.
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

    exists = await run_in_threadpool(_patient_account_exists_sync, uid)
    if not exists:
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="Account session has been revoked or deleted. Please sign in again."
        )
    return uid


async def get_optional_patient_id(authorization: Optional[str] = Header(default=None)) -> Optional[int]:
    """
    Validates Bearer token if provided for mobile patient sessions.
    Returns None if unauthenticated, deleted, or if a non-mobile token is presented.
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

    exists = await run_in_threadpool(_patient_account_exists_sync, uid)
    return uid if exists else None


async def get_optional_web_patient_scope(authorization: Optional[str] = Header(default=None)) -> Optional[Dict[str, Any]]:
    """Extracts scoped Patient Web session claims if a web_patient JWT is provided."""
    if not authorization:
        return None
    parts = authorization.split(' ', 1)
    if len(parts) != 2 or parts[0].lower() != 'bearer':
        return None
    payload = decode_access_token(parts[1].strip())
    if not payload or payload.get("role") != "web_patient":
        return None
    pid = str(payload.get("patient_id") or "").strip()
    return {"patient_id": pid} if pid else None
