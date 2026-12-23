import logging
from typing import AsyncGenerator
from sqlalchemy.ext.asyncio import create_async_engine, async_sessionmaker, AsyncSession
from sqlalchemy import event, text
from app.core.config import settings
from app.db.base import Base
from app.db.models import Patient, WoundAssessment, PhysicianValidation, ReverificationRequest

logger = logging.getLogger("heal6.database")

# Build async engine according to DB dialect (local SQLite vs Cloud PostgreSQL / Supabase)
connect_args = {}
engine_kwargs = {"echo": False, "future": True}

db_url = settings.async_database_url
if db_url.startswith("sqlite"):
    connect_args["check_same_thread"] = False
    connect_args["timeout"] = 60.0
else:
    # Supabase Supavisor / PgBouncer transaction pooler (:6543) requires disabling prepared statement caches
    connect_args["statement_cache_size"] = 0
    connect_args["prepared_statement_cache_size"] = 0
    connect_args["timeout"] = 15.0
    connect_args["command_timeout"] = 30.0
    if settings.postgres_ssl_required:
        connect_args["ssl"] = "require"

    # Cloud-safe connection pool limits (respects Supabase Free/Starter & Render/Railway connection caps)
    engine_kwargs.update({
        "pool_size": 3,
        "max_overflow": 4,
        "pool_timeout": 15,
        "pool_pre_ping": True,
        "pool_recycle": 300,
    })

engine = create_async_engine(db_url, connect_args=connect_args, **engine_kwargs)

if db_url.startswith("sqlite"):
    @event.listens_for(engine.sync_engine, "connect")
    def _set_sqlite_pragmas(dbapi_connection, _connection_record):
        cursor = dbapi_connection.cursor()
        try:
            cursor.execute("PRAGMA journal_mode=WAL;")
            cursor.execute("PRAGMA synchronous=NORMAL;")
            cursor.execute("PRAGMA busy_timeout=60000;")
            cursor.execute("PRAGMA foreign_keys=ON;")
        except Exception as pragma_err:
            logger.warning(f"Could not set SQLite pragmas: {pragma_err}")
        finally:
            cursor.close()

AsyncSessionLocal = async_sessionmaker(
    bind=engine,
    class_=AsyncSession,
    expire_on_commit=False,
    autoflush=False
)


async def get_db() -> AsyncGenerator[AsyncSession, None]:
    """FastAPI dependency yielding an isolated async database session."""
    async with AsyncSessionLocal() as session:
        try:
            yield session
            await session.commit()
        except Exception:
            await session.rollback()
            raise
        finally:
            await session.close()


async def check_db_connectivity() -> bool:
    """Verifies live relational database connectivity for /health and /ready probes."""
    try:
        async with engine.connect() as conn:
            await conn.execute(text("SELECT 1"))
        return True
    except Exception as exc:
        logger.error(f"Database connectivity check failed: {exc}")
        return False


async def init_db():
    """
    Initializes relational database schema and runs idempotent column migrations.
    In production, prefer `alembic upgrade head` prior to app start; this remains
    safe and idempotent across SQLite and PostgreSQL.
    """
    async with engine.begin() as conn:
        if conn.dialect.name == "postgresql":
            await conn.execute(text("SELECT pg_advisory_xact_lock(64206421)"))
        await conn.run_sync(Base.metadata.create_all)
        migrations = [
            ("review_status", "TEXT DEFAULT 'Reviewed & Prescribed'"),
            ("prescriptions", "JSON" if not db_url.startswith("sqlite") else "TEXT"),
            ("precautions", "JSON" if not db_url.startswith("sqlite") else "TEXT"),
            ("follow_up_date", "TEXT"),
            ("call_back_days", "INTEGER")
        ]
        if db_url.startswith("sqlite"):
            res = await conn.exec_driver_sql("PRAGMA table_info(physician_validations);")
            existing_cols = {row[1] for row in res.fetchall()}
            for col, col_type in migrations:
                if col not in existing_cols:
                    await conn.exec_driver_sql(f"ALTER TABLE physician_validations ADD COLUMN {col} {col_type};")

            p_res = await conn.exec_driver_sql("PRAGMA table_info(patients);")
            p_cols = {row[1] for row in p_res.fetchall()}
            if "clinic_id" not in p_cols:
                await conn.exec_driver_sql("ALTER TABLE patients ADD COLUMN clinic_id VARCHAR(64) NOT NULL DEFAULT 'default-clinic';")
            await conn.exec_driver_sql("CREATE INDEX IF NOT EXISTS ix_patients_clinic_id ON patients (clinic_id);")
        else:
            for col, col_type in migrations:
                try:
                    async with conn.begin_nested():
                        await conn.exec_driver_sql(
                            f"ALTER TABLE physician_validations ADD COLUMN IF NOT EXISTS {col} {col_type};"
                        )
                except Exception:
                    pass
            try:
                async with conn.begin_nested():
                    await conn.exec_driver_sql(
                        "ALTER TABLE patients ADD COLUMN IF NOT EXISTS clinic_id VARCHAR(64) NOT NULL DEFAULT 'default-clinic';"
                    )
                    await conn.exec_driver_sql(
                        "CREATE INDEX IF NOT EXISTS ix_patients_clinic_id ON patients (clinic_id);"
                    )
            except Exception:
                pass
