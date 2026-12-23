"""
Heal6 Backend Pytest Fixtures & Strict Test Isolation Configuration
===================================================================
Guarantees 100% isolation BEFORE any app module imports:
- Redirects DATABASE_URL and HEAL6_PATIENT_DB_PATH to an isolated temp SQLite DB
  so running pytest NEVER reads or pollutes backend/heal6_clinical.db.
- Provides doctor & patient JWT auth header helpers for RBAC-protected routes.
"""

import atexit
import os
import shutil
import sys
import tempfile

# Load greenlet before PyTorch/ONNX Runtime in Windows test sessions to avoid static TLS exhaustion
try:
    import greenlet as _greenlet  # noqa: F401
except ImportError:
    pass

# CRITICAL: Set isolated temp DB env vars BEFORE importing any `app.*` module!
_TEST_TMP_DIR = tempfile.mkdtemp(prefix="heal6_pytest_")
_ISOLATED_DB_FILE = os.path.join(_TEST_TMP_DIR, "test_heal6_isolated.db").replace("\\", "/")
os.environ["DATABASE_URL"] = f"sqlite+aiosqlite:///{_ISOLATED_DB_FILE}"
os.environ["HEAL6_PATIENT_DB_PATH"] = _ISOLATED_DB_FILE
os.environ["HEAL6_FORCE_SQLITE_PATIENT_DB"] = "1"
os.environ["STORAGE_BACKEND"] = "local"
os.environ["ENVIRONMENT"] = "development"


def _cleanup_test_dir():
    shutil.rmtree(_TEST_TMP_DIR, ignore_errors=True)


atexit.register(_cleanup_test_dir)

backend_dir = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
if backend_dir not in sys.path:
    sys.path.insert(0, backend_dir)

try:
    import pytest
    import pytest_asyncio
    from sqlalchemy.ext.asyncio import create_async_engine, async_sessionmaker, AsyncSession
    from app.db.base import Base

    @pytest.fixture(scope="session")
    def test_db_path():
        return _ISOLATED_DB_FILE

    @pytest_asyncio.fixture(scope="function")
    async def isolated_db_engine(test_db_path):
        database_url = f"sqlite+aiosqlite:///{test_db_path}"
        engine = create_async_engine(database_url, echo=False)
        async with engine.begin() as conn:
            await conn.run_sync(Base.metadata.create_all)
        yield engine
        async with engine.begin() as conn:
            await conn.run_sync(Base.metadata.drop_all)
        await engine.dispose()

    @pytest_asyncio.fixture(scope="function")
    async def isolated_session(isolated_db_engine):
        SessionLocal = async_sessionmaker(bind=isolated_db_engine, class_=AsyncSession, expire_on_commit=False)
        async with SessionLocal() as session:
            yield session
            await session.rollback()

    def pytest_sessionfinish(session, exitstatus):
        """Ensure shared async SQLAlchemy engine disposes cleanly so aiosqlite threads never linger."""
        import asyncio
        try:
            from app.core.database import engine as _shared_engine
            asyncio.run(_shared_engine.dispose())
        except Exception:
            pass
except ImportError:
    # Allows helper imports even when running standalone unittest/python scripts without pytest installed
    pass


def make_doctor_auth_headers() -> dict:
    from app.core.security import create_access_token

    token = create_access_token(
        data={
            "sub": "dr.sharma@heal6.health",
            "name": "Dr. Aravind Sharma, MD",
            "role": "Attending Podiatric & DFU Specialist",
            "department": "Endocrinology & DFU Specialist",
            "license": "MED-IND-2026-88412",
        }
    )
    return {"Authorization": f"Bearer {token}"}
