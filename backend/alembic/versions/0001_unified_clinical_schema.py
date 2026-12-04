"""Unified initial Heal6 clinical schema (all 13 tables: SQLite & PostgreSQL/Supabase)

Revision ID: 0001_unified_clinical_schema
Revises:
Create Date: 2026-11-27
"""
from typing import Sequence, Union
from alembic import op
import sqlalchemy as sa

revision: str = "0001_unified_clinical_schema"
down_revision: Union[str, None] = None
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None


def _existing_tables() -> set:
    bind = op.get_bind()
    return set(sa.inspect(bind).get_table_names())


def upgrade() -> None:
    existing = _existing_tables()
    is_pg = op.get_bind().dialect.name == "postgresql"
    id_type = sa.BigInteger() if is_pg else sa.Integer()

    # 1-4: Core Clinical Triage ORM Tables
    if "patients" not in existing:
        op.create_table(
            "patients",
            sa.Column("id", sa.String(length=64), primary_key=True),
            sa.Column("name", sa.String(length=128), nullable=False, index=True),
            sa.Column("age", sa.Integer(), nullable=True),
            sa.Column("gender", sa.String(length=32), nullable=True),
            sa.Column("diabetes_type", sa.String(length=128), nullable=True),
            sa.Column("hba1c", sa.String(length=32), nullable=True),
            sa.Column("is_archived", sa.Boolean(), nullable=False, server_default=sa.text("false" if is_pg else "0")),
            sa.Column("reverification_requested", sa.Boolean(), nullable=False, server_default=sa.text("false" if is_pg else "0")),
            sa.Column("patient_notes", sa.Text(), nullable=True),
            sa.Column("created_at", sa.DateTime(timezone=True), nullable=True),
            sa.Column("updated_at", sa.DateTime(timezone=True), nullable=True),
        )

    if "wound_assessments" not in existing:
        op.create_table(
            "wound_assessments",
            sa.Column("id", sa.String(length=36), primary_key=True),
            sa.Column("patient_id", sa.String(length=64), sa.ForeignKey("patients.id", ondelete="CASCADE"), nullable=False, index=True),
            sa.Column("location_label", sa.String(length=128), nullable=True),
            sa.Column("site_score", sa.Integer(), server_default="0"),
            sa.Column("ischemia_score", sa.Integer(), server_default="0"),
            sa.Column("neuropathy_score", sa.Integer(), server_default="0"),
            sa.Column("bacterial_score", sa.Integer(), server_default="0"),
            sa.Column("area_score", sa.Integer(), server_default="0"),
            sa.Column("depth_score", sa.Integer(), server_default="0"),
            sa.Column("sinbad_score", sa.Integer(), server_default="0", index=True),
            sa.Column("wound_area_cm2", sa.Float(), server_default="0.0"),
            sa.Column("aruco_calibration", sa.Float(), server_default="42.0"),
            sa.Column("aruco_detected", sa.Boolean(), server_default=sa.text("false" if is_pg else "0")),
            sa.Column("infection_risk_percent", sa.Float(), server_default="0.0"),
            sa.Column("convnext_confidence", sa.Float(), server_default="0.0"),
            sa.Column("tissue_granulation_percent", sa.Float(), server_default="0.0"),
            sa.Column("tissue_slough_percent", sa.Float(), server_default="0.0"),
            sa.Column("tissue_necrotic_percent", sa.Float(), server_default="0.0"),
            sa.Column("original_image", sa.Text(), nullable=True),
            sa.Column("mask_image", sa.Text(), nullable=True),
            sa.Column("healing_estimate_weeks", sa.String(length=64), nullable=True),
            sa.Column("triage_level", sa.String(length=64), nullable=True),
            sa.Column("triage_color", sa.String(length=32), nullable=True),
            sa.Column("triage_bg", sa.String(length=32), nullable=True),
            sa.Column("radar_data", sa.JSON(), nullable=True),
            sa.Column("trajectory_data", sa.JSON(), nullable=True),
            sa.Column("action_plan", sa.JSON(), nullable=True),
            sa.Column("verified_by_doctor", sa.Boolean(), server_default=sa.text("false" if is_pg else "0")),
            sa.Column("doctor_verification_notes", sa.Text(), nullable=True),
            sa.Column("final_verified_score", sa.Integer(), nullable=True),
            sa.Column("timestamp", sa.DateTime(timezone=True), nullable=True, index=True),
        )

    if "physician_validations" not in existing:
        op.create_table(
            "physician_validations",
            sa.Column("id", sa.String(length=36), primary_key=True),
            sa.Column("assessment_id", sa.String(length=36), sa.ForeignKey("wound_assessments.id", ondelete="CASCADE"), nullable=False, unique=True, index=True),
            sa.Column("physician_id", sa.String(length=64), nullable=False, server_default="DR-SHARMA-01"),
            sa.Column("physician_name", sa.String(length=128), nullable=False),
            sa.Column("verified_at", sa.DateTime(timezone=True), nullable=True),
            sa.Column("verified_ischemia", sa.Boolean(), server_default=sa.text("false" if is_pg else "0")),
            sa.Column("verified_depth", sa.Boolean(), server_default=sa.text("false" if is_pg else "0")),
            sa.Column("final_verified_score", sa.Integer(), nullable=False),
            sa.Column("doctor_notes", sa.Text(), nullable=True),
            sa.Column("review_status", sa.String(length=64), server_default="Reviewed & Prescribed"),
            sa.Column("prescriptions", sa.JSON(), nullable=True),
            sa.Column("precautions", sa.JSON(), nullable=True),
            sa.Column("follow_up_date", sa.String(length=32), nullable=True),
            sa.Column("call_back_days", sa.Integer(), nullable=True),
            sa.Column("is_dispatched_to_his", sa.Boolean(), server_default=sa.text("true" if is_pg else "1")),
        )

    if "reverification_requests" not in existing:
        op.create_table(
            "reverification_requests",
            sa.Column("id", sa.String(length=36), primary_key=True),
            sa.Column("patient_id", sa.String(length=64), sa.ForeignKey("patients.id", ondelete="CASCADE"), nullable=False, index=True),
            sa.Column("patient_notes", sa.Text(), nullable=True),
            sa.Column("status", sa.String(length=32), server_default="PENDING"),
            sa.Column("requested_at", sa.DateTime(timezone=True), nullable=True),
        )

    # 5-14: Unified Patient Auth, Reports, Appointments, Reviews, Referrals, Push Tokens & Audit Tables
    if "users" not in existing:
        op.create_table(
            "users",
            sa.Column("id", id_type, primary_key=True, autoincrement=True),
            sa.Column("email", sa.Text(), nullable=False, unique=True),
            sa.Column("name", sa.Text(), nullable=False),
            sa.Column("password_hash", sa.Text(), nullable=True),
            sa.Column("auth_provider", sa.Text(), nullable=False, server_default="email"),
            sa.Column("google_sub", sa.Text(), nullable=True, unique=True),
            sa.Column("consent_accepted_at", sa.Text(), server_default=""),
            sa.Column("role", sa.Text(), server_default=""),
            sa.Column("department", sa.Text(), server_default=""),
            sa.Column("license", sa.Text(), server_default=""),
            sa.Column("facility", sa.Text(), server_default=""),
            sa.Column("created_at", sa.Text(), nullable=False),
        )

    if "profiles" not in existing:
        op.create_table(
            "profiles",
            sa.Column("user_id", id_type, sa.ForeignKey("users.id", ondelete="CASCADE"), primary_key=True),
            sa.Column("name", sa.Text(), nullable=False, server_default=""),
            sa.Column("age", sa.Text(), nullable=False, server_default=""),
            sa.Column("gender", sa.Text(), nullable=False, server_default=""),
            sa.Column("date_of_birth", sa.Text(), nullable=False, server_default=""),
            sa.Column("height_cm", sa.Text(), nullable=False, server_default=""),
            sa.Column("weight_kg", sa.Text(), nullable=False, server_default=""),
            sa.Column("blood_group", sa.Text(), nullable=False, server_default=""),
            sa.Column("diabetes_type", sa.Text(), nullable=False, server_default="type2"),
            sa.Column("diabetes_duration_years", sa.Text(), nullable=False, server_default=""),
            sa.Column("previous_ulcer", sa.Integer(), nullable=False, server_default="0"),
            sa.Column("symptoms", sa.Text(), nullable=False, server_default=""),
            sa.Column("allergies", sa.Text(), nullable=False, server_default=""),
            sa.Column("phone", sa.Text(), nullable=False, server_default=""),
            sa.Column("emergency_contact", sa.Text(), nullable=False, server_default=""),
            sa.Column("updated_at", sa.Text(), nullable=False),
        )

    if "mobile_reports" not in existing:
        op.create_table(
            "mobile_reports",
            sa.Column("id", id_type, primary_key=True, autoincrement=True),
            sa.Column("user_id", id_type, sa.ForeignKey("users.id", ondelete="CASCADE"), nullable=True, index=True),
            sa.Column("report_number", sa.Text(), nullable=False, unique=True),
            sa.Column("assessment_id", sa.Text(), nullable=False, unique=True),
            sa.Column("patient_identifier", sa.Text(), nullable=False, index=True),
            sa.Column("generated_at", sa.Text(), nullable=False),
            sa.Column("image_path", sa.Text(), nullable=False),
            sa.Column("latitude", sa.Float(), nullable=True),
            sa.Column("longitude", sa.Float(), nullable=True),
            sa.Column("access_code_hash", sa.Text(), nullable=True),
            sa.Column("payload_json", sa.Text(), nullable=False),
        )

    if "appointments" not in existing:
        op.create_table(
            "appointments",
            sa.Column("id", id_type, primary_key=True, autoincrement=True),
            sa.Column("user_id", id_type, sa.ForeignKey("users.id", ondelete="CASCADE"), nullable=True, index=True),
            sa.Column("patient_identifier", sa.Text(), server_default="", index=True),
            sa.Column("patient_name", sa.Text(), server_default=""),
            sa.Column("reason", sa.Text(), nullable=False),
            sa.Column("preferred_date", sa.Text(), nullable=False, index=True),
            sa.Column("preferred_time", sa.Text(), server_default=""),
            sa.Column("notes", sa.Text(), nullable=False, server_default=""),
            sa.Column("status", sa.Text(), nullable=False, server_default="REQUESTED"),
            sa.Column("created_at", sa.Text(), nullable=False),
        )

    if "pdf_tokens" not in existing:
        op.create_table(
            "pdf_tokens",
            sa.Column("token", sa.Text(), primary_key=True),
            sa.Column("report_number", sa.Text(), nullable=False, index=True),
            sa.Column("expires_at", sa.Text(), nullable=False),
        )

    if "doctor_reviews" not in existing:
        op.create_table(
            "doctor_reviews",
            sa.Column("id", id_type, primary_key=True, autoincrement=True),
            sa.Column("patient_identifier", sa.Text(), nullable=False, index=True),
            sa.Column("report_number", sa.Text(), nullable=True, index=True),
            sa.Column("physician_name", sa.Text(), nullable=False),
            sa.Column("doctor_notes", sa.Text(), nullable=True),
            sa.Column("review_status", sa.Text(), nullable=False),
            sa.Column("prescriptions_json", sa.Text(), nullable=True),
            sa.Column("precautions_json", sa.Text(), nullable=True),
            sa.Column("follow_up_date", sa.Text(), nullable=True),
            sa.Column("call_back_days", sa.Integer(), nullable=True),
            sa.Column("created_at", sa.Text(), nullable=False),
        )

    if "clinical_audit_log" not in existing:
        op.create_table(
            "clinical_audit_log",
            sa.Column("id", id_type, primary_key=True, autoincrement=True),
            sa.Column("actor_role", sa.Text(), nullable=False),
            sa.Column("actor_id", sa.Text(), nullable=False),
            sa.Column("actor_name", sa.Text(), nullable=False, server_default=""),
            sa.Column("action", sa.Text(), nullable=False),
            sa.Column("resource_type", sa.Text(), nullable=False, server_default=""),
            sa.Column("resource_id", sa.Text(), nullable=False, server_default=""),
            sa.Column("details_json", sa.Text(), nullable=False, server_default="{}"),
            sa.Column("ip_address", sa.Text(), nullable=False, server_default=""),
            sa.Column("created_at", sa.Text(), nullable=False, index=True),
        )

    if "password_reset_codes" not in existing:
        op.create_table(
            "password_reset_codes",
            sa.Column("id", id_type, primary_key=True, autoincrement=True),
            sa.Column("user_id", id_type, sa.ForeignKey("users.id", ondelete="CASCADE"), nullable=False, index=True),
            sa.Column("email", sa.Text(), nullable=False, index=True),
            sa.Column("code_hash", sa.Text(), nullable=False),
            sa.Column("expires_at", sa.Text(), nullable=False),
            sa.Column("used", sa.Integer(), nullable=False, server_default="0"),
            sa.Column("created_at", sa.Text(), nullable=False),
        )

    if "vascular_referrals" not in existing:
        op.create_table(
            "vascular_referrals",
            sa.Column("id", id_type, primary_key=True, autoincrement=True),
            sa.Column("referral_code", sa.Text(), nullable=False, unique=True),
            sa.Column("patient_id", sa.Text(), nullable=False, index=True),
            sa.Column("patient_name", sa.Text(), nullable=True),
            sa.Column("department", sa.Text(), nullable=False),
            sa.Column("department_label", sa.Text(), nullable=False),
            sa.Column("priority", sa.Text(), nullable=False),
            sa.Column("clinical_notes", sa.Text(), nullable=False),
            sa.Column("physician_name", sa.Text(), nullable=False),
            sa.Column("sinbad_score", sa.Integer(), server_default="0"),
            sa.Column("wound_area_cm2", sa.Float(), server_default="0.0"),
            sa.Column("infection_risk_percent", sa.Float(), server_default="0.0"),
            sa.Column("location_label", sa.Text(), nullable=True),
            sa.Column("status", sa.Text(), nullable=False, server_default="DISPATCHED"),
            sa.Column("fhir_json", sa.Text(), nullable=True),
            sa.Column("created_at", sa.Text(), nullable=False),
        )

    if "device_push_tokens" not in existing:
        op.create_table(
            "device_push_tokens",
            sa.Column("id", id_type, primary_key=True, autoincrement=True),
            sa.Column("user_id", id_type, sa.ForeignKey("users.id", ondelete="CASCADE"), nullable=False, index=True),
            sa.Column("expo_push_token", sa.Text(), nullable=False, unique=True),
            sa.Column("platform", sa.Text(), nullable=False, server_default="unknown"),
            sa.Column("updated_at", sa.Text(), nullable=False),
        )


def downgrade() -> None:
    for tbl in (
        "device_push_tokens",
        "vascular_referrals",
        "password_reset_codes",
        "clinical_audit_log",
        "doctor_reviews",
        "pdf_tokens",
        "appointments",
        "mobile_reports",
        "profiles",
        "users",
        "reverification_requests",
        "physician_validations",
        "wound_assessments",
        "patients",
    ):
        op.drop_table(tbl)
