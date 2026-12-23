import os
import sys
from logging.config import fileConfig

from sqlalchemy import engine_from_config, pool
from alembic import context

# Ensure backend root is importable
BACKEND_DIR = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
if BACKEND_DIR not in sys.path:
    sys.path.insert(0, BACKEND_DIR)

from app.core.config import settings
from app.db.base import Base
from app.db.models import Patient, WoundAssessment, PhysicianValidation, ReverificationRequest  # noqa: F401

config = context.config
if config.config_file_name is not None:
    fileConfig(config.config_file_name)

# Escape `%` so ConfigParser interpolation never fails on URL-encoded cloud DB passwords (e.g. %40, %21)
_alembic_url = config.get_main_option("sqlalchemy.url") or settings.alembic_database_url
config.set_main_option("sqlalchemy.url", _alembic_url.replace("%", "%%"))
target_metadata = Base.metadata


def run_migrations_offline() -> None:
    context.configure(
        url=_alembic_url,
        target_metadata=target_metadata,
        literal_binds=True,
        dialect_opts={"paramstyle": "named"},
    )
    with context.begin_transaction():
        context.run_migrations()


def run_migrations_online() -> None:
    from sqlalchemy import create_engine as _create_sync_engine, text as sa_text
    connectable = _create_sync_engine(_alembic_url, poolclass=pool.NullPool)
    with connectable.connect() as connection:
        is_pg = connection.dialect.name == "postgresql"
        if is_pg:
            connection.execute(sa_text("SELECT pg_advisory_lock(72461001)"))
        try:
            context.configure(connection=connection, target_metadata=target_metadata)
            with context.begin_transaction():
                context.run_migrations()
        finally:
            if is_pg:
                try:
                    connection.execute(sa_text("SELECT pg_advisory_unlock(72461001)"))
                except Exception:
                    pass


if context.is_offline_mode():
    run_migrations_offline()
else:
    run_migrations_online()
