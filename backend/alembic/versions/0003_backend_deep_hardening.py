"""Backend deep audit hardening: profiles.hba1c, pdf_tokens actor/purpose & column length parity

Revision ID: 0003_deep_hardening
Revises: 0002_wave4_sec_consent
Create Date: 2026-12-16
"""
from typing import Sequence, Union
from alembic import op
import sqlalchemy as sa

revision: str = "0003_deep_hardening"
down_revision: Union[str, None] = "0002_wave4_sec_consent"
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
    is_pg = op.get_bind().dialect.name == "postgresql"

    if "profiles" in existing:
        prof_cols = _existing_columns("profiles")
        if "hba1c" not in prof_cols:
            op.add_column("profiles", sa.Column("hba1c", sa.Text(), server_default=""))

    if "pdf_tokens" in existing:
        tok_cols = _existing_columns("pdf_tokens")
        if "actor_id" not in tok_cols:
            op.add_column("pdf_tokens", sa.Column("actor_id", sa.Text(), server_default=""))
        if "purpose" not in tok_cols:
            op.add_column("pdf_tokens", sa.Column("purpose", sa.Text(), server_default="pdf"))

    if is_pg:
        if "patients" in existing:
            op.alter_column("patients", "diabetes_type", existing_type=sa.String(length=64), type_=sa.String(length=128), existing_nullable=True)
            op.alter_column("patients", "hba1c", existing_type=sa.String(length=16), type_=sa.String(length=32), existing_nullable=True)
            op.alter_column("patients", "age", existing_type=sa.Integer(), nullable=True)
            op.alter_column("patients", "gender", existing_type=sa.String(length=32), nullable=True)
        if "wound_assessments" in existing:
            op.alter_column("wound_assessments", "triage_color", existing_type=sa.String(length=16), type_=sa.String(length=32), existing_nullable=True)
            op.alter_column("wound_assessments", "triage_bg", existing_type=sa.String(length=16), type_=sa.String(length=32), existing_nullable=True)


def downgrade() -> None:
    existing = _existing_tables()
    if "pdf_tokens" in existing:
        tok_cols = _existing_columns("pdf_tokens")
        to_drop = [c for c in ("purpose", "actor_id") if c in tok_cols]
        if to_drop:
            with op.batch_alter_table("pdf_tokens") as batch_op:
                for col in to_drop:
                    batch_op.drop_column(col)

    if "profiles" in existing:
        prof_cols = _existing_columns("profiles")
        if "hba1c" in prof_cols:
            with op.batch_alter_table("profiles") as batch_op:
                batch_op.drop_column("hba1c")
