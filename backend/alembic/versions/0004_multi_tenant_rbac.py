"""Multi-tenant clinic_id isolation & clinician RBAC columns (clinic_role, is_active)

Revision ID: 0004_multi_tenant_rbac
Revises: 0003_deep_hardening
Create Date: 2026-12-16
"""
from typing import Sequence, Union
from alembic import op
import sqlalchemy as sa

revision: str = "0004_multi_tenant_rbac"
down_revision: Union[str, None] = "0003_deep_hardening"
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


def _existing_indexes(table_name: str) -> set:
    bind = op.get_bind()
    try:
        return {idx["name"] for idx in sa.inspect(bind).get_indexes(table_name) if idx.get("name")}
    except Exception:
        return set()


def upgrade() -> None:
    existing = _existing_tables()

    if "patients" in existing:
        cols = _existing_columns("patients")
        if "clinic_id" not in cols:
            op.add_column("patients", sa.Column("clinic_id", sa.String(length=64), server_default="default-clinic", nullable=False))
        if "ix_patients_clinic_id" not in _existing_indexes("patients"):
            op.create_index("ix_patients_clinic_id", "patients", ["clinic_id"])

    if "users" in existing:
        cols = _existing_columns("users")
        if "clinic_id" not in cols:
            op.add_column("users", sa.Column("clinic_id", sa.Text(), server_default="default-clinic", nullable=False))
        if "clinic_role" not in cols:
            op.add_column("users", sa.Column("clinic_role", sa.Text(), server_default="attending", nullable=False))
        if "is_active" not in cols:
            op.add_column("users", sa.Column("is_active", sa.Integer(), server_default="1", nullable=False))
        if "ix_users_clinic_id" not in _existing_indexes("users"):
            op.create_index("ix_users_clinic_id", "users", ["clinic_id"])

    for tbl in ("appointments", "mobile_reports", "vascular_referrals", "clinical_audit_log"):
        if tbl in existing:
            cols = _existing_columns(tbl)
            if "clinic_id" not in cols:
                op.add_column(tbl, sa.Column("clinic_id", sa.Text(), server_default="default-clinic", nullable=False))
            idx_name = f"ix_{tbl}_clinic_id"
            if idx_name not in _existing_indexes(tbl):
                op.create_index(idx_name, tbl, ["clinic_id"])


def downgrade() -> None:
    existing = _existing_tables()
    for tbl in ("clinical_audit_log", "vascular_referrals", "mobile_reports", "appointments"):
        if tbl in existing:
            idx_name = f"ix_{tbl}_clinic_id"
            if idx_name in _existing_indexes(tbl):
                op.drop_index(idx_name, table_name=tbl)
            if "clinic_id" in _existing_columns(tbl):
                with op.batch_alter_table(tbl) as batch_op:
                    batch_op.drop_column("clinic_id")

    if "users" in existing:
        if "ix_users_clinic_id" in _existing_indexes("users"):
            op.drop_index("ix_users_clinic_id", table_name="users")
        cols = _existing_columns("users")
        to_drop = [c for c in ("is_active", "clinic_role", "clinic_id") if c in cols]
        if to_drop:
            with op.batch_alter_table("users") as batch_op:
                for c in to_drop:
                    batch_op.drop_column(c)

    if "patients" in existing:
        if "ix_patients_clinic_id" in _existing_indexes("patients"):
            op.drop_index("ix_patients_clinic_id", table_name="patients")
        if "clinic_id" in _existing_columns("patients"):
            with op.batch_alter_table("patients") as batch_op:
                batch_op.drop_column("clinic_id")
