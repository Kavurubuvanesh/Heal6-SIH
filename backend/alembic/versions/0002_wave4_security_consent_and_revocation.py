"""Wave 4 security & compliance schema: JWT revocation denylist, password-reset invalidation, walk-in consent

Revision ID: 0002_wave4_security_consent_and_revocation
Revises: 0001_unified_clinical_schema
Create Date: 2026-12-07
"""
from typing import Sequence, Union
from alembic import op
import sqlalchemy as sa

revision: str = "0002_wave4_security_consent_and_revocation"
down_revision: Union[str, None] = "0001_unified_clinical_schema"
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None


def _existing_tables() -> set:
    bind = op.get_bind()
    return set(sa.inspect(bind).get_table_names())


def _existing_columns(table_name: str) -> set:
    bind = op.get_bind()
    try:
        return {c["name"] for c in sa.inspect(bind).get_columns(table_name)}
    except Exception:
        return set()


def upgrade() -> None:
    existing = _existing_tables()

    if "revoked_tokens" not in existing:
        op.create_table(
            "revoked_tokens",
            sa.Column("jti", sa.Text(), primary_key=True),
            sa.Column("actor_type", sa.Text(), nullable=False, server_default="unknown"),
            sa.Column("actor_id", sa.Text(), nullable=False, server_default=""),
            sa.Column("expires_at", sa.Text(), nullable=False, index=True),
            sa.Column("revoked_at", sa.Text(), nullable=False),
        )

    if "users" in existing:
        user_cols = _existing_columns("users")
        if "tokens_invalidated_before" not in user_cols:
            op.add_column("users", sa.Column("tokens_invalidated_before", sa.Text(), server_default=""))

    if "mobile_reports" in existing:
        rep_cols = _existing_columns("mobile_reports")
        if "consent_accepted_at" not in rep_cols:
            op.add_column("mobile_reports", sa.Column("consent_accepted_at", sa.Text(), server_default=""))
        if "consent_version" not in rep_cols:
            op.add_column("mobile_reports", sa.Column("consent_version", sa.Text(), server_default=""))


def downgrade() -> None:
    existing = _existing_tables()
    if "revoked_tokens" in existing:
        op.drop_table("revoked_tokens")
