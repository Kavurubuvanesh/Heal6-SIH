import uuid
from datetime import datetime, timezone
from typing import List, Optional, Dict, Any
from sqlalchemy.ext.asyncio import AsyncSession
from sqlalchemy import select, desc, func, update, case, or_, and_, not_, Text, cast
from sqlalchemy.orm import selectinload
from sqlalchemy.orm.attributes import flag_modified
from app.db.models.assessment import WoundAssessment
from app.db.models.patient import Patient
from app.db.models.validation import PhysicianValidation
from app.db.models.reverify import ReverificationRequest
from app.core.clinical_triage import compute_verified_triage_metadata


def _coalesce(*values, default=0.0):
    for v in values:
        if v is not None:
            return v
    return default


def _trunc(value: Optional[str], max_len: int, default: str = "") -> str:
    if value is None:
        return default
    cleaned = str(value).strip()
    return (cleaned or default)[:max_len]


def _escape_like(term: str) -> str:
    return term.replace("\\", "\\\\").replace("%", "\\%").replace("_", "\\_")


def _build_search_clause(search_q: str):
    """Matches queue/registry searches across name, MRN, diabetes type, HbA1c, site, assessment ID, and report number."""
    like_pattern = f"%{_escape_like(search_q)}%"
    return or_(
        func.lower(func.coalesce(Patient.name, "")).like(like_pattern, escape="\\"),
        func.lower(func.coalesce(Patient.id, "")).like(like_pattern, escape="\\"),
        func.lower(func.coalesce(Patient.diabetes_type, "")).like(like_pattern, escape="\\"),
        func.lower(func.coalesce(Patient.hba1c, "")).like(like_pattern, escape="\\"),
        func.lower(func.coalesce(WoundAssessment.location_label, "")).like(like_pattern, escape="\\"),
        func.lower(func.coalesce(WoundAssessment.id, "")).like(like_pattern, escape="\\"),
        func.lower(func.coalesce(cast(WoundAssessment.action_plan, Text), "")).like(like_pattern, escape="\\"),
    )


def _triage_metadata_for_sinbad(score: int) -> tuple[str, str, str, str]:
    if score >= 5:
        return ("CRITICAL SURGICAL EMERGENCY", "#f43f5e", "#fff1f2", "20 - 28 Weeks")
    if score >= 4:
        return ("URGENT SURGICAL TRIAGE", "#f43f5e", "#fff1f2", "12 - 16 Weeks")
    if score >= 2:
        return ("MODERATE RISK", "#f59e0b", "#fffbeb", "6 - 8 Weeks")
    return ("LOW RISK", "#10b981", "#ecfdf5", "3 - 4 Weeks")


def _verified_headline_for_sinbad(score: int, triage_level: str = "") -> str:
    tl_upper = str(triage_level or "").upper()
    if score >= 4 or "CRITICAL" in tl_upper or "URGENT" in tl_upper or "HIGH" in tl_upper:
        return "Urgent surgical/vascular specialist escalation required within 24-48 hours (Physician Verified)."
    if score >= 2 or "MODERATE" in tl_upper:
        return "Moderate diabetic foot risk — specialist offloading, wound bed care & podiatry follow-up within 7 days (Physician Verified)."
    return "Low current foot risk — continue preventive foot hygiene and routine surveillance (Physician Verified)."


async def get_active_triage_queue(
    db: AsyncSession,
    include_archived: bool = False,
    archived_only: bool = False,
    search: Optional[str] = None,
    risk: Optional[str] = None,
    verified: Optional[bool] = None,
    reverify_only: bool = False,
    clinic_id: Optional[str] = None,
    sort_by: str = "urgency",
    limit: Optional[int] = None,
    offset: int = 0,
    compact_list: bool = True,
) -> List[Dict[str, Any]]:
    """
    Returns each patient's LATEST assessment, filtered, sorted, and paginated purely in SQL
    (safe for NULL timestamps, Postgres 16, and SQLite) so only the requested page's rows
    are loaded into Python memory.
    """
    ts_null_rank = case((WoundAssessment.timestamp.is_(None), 1), else_=0)
    win_subq = (
        select(
            WoundAssessment.id.label("asmt_id"),
            WoundAssessment.patient_id.label("win_patient_id"),
            func.row_number()
            .over(
                partition_by=WoundAssessment.patient_id,
                order_by=[ts_null_rank.asc(), desc(WoundAssessment.timestamp), desc(WoundAssessment.id)],
            )
            .label("rn"),
            func.count(WoundAssessment.id)
            .over(partition_by=WoundAssessment.patient_id)
            .label("scan_count"),
        )
    ).subquery()

    effective_score_expr = case(
        (
            WoundAssessment.verified_by_doctor.is_(True),
            func.coalesce(WoundAssessment.final_verified_score, WoundAssessment.sinbad_score, 0),
        ),
        else_=func.coalesce(WoundAssessment.sinbad_score, 0),
    )

    stmt = (
        select(WoundAssessment, win_subq.c.scan_count)
        .join(win_subq, WoundAssessment.id == win_subq.c.asmt_id)
        .join(WoundAssessment.patient)
        .options(
            selectinload(WoundAssessment.patient),
            selectinload(WoundAssessment.validation),
        )
        .where(win_subq.c.rn == 1)
    )

    if clinic_id:
        stmt = stmt.where(Patient.clinic_id == str(clinic_id).strip())

    if archived_only:
        stmt = stmt.where(Patient.is_archived.is_(True))
    elif not include_archived:
        stmt = stmt.where(Patient.is_archived.is_(False))

    search_q = (search or "").strip().lower()
    if search_q:
        stmt = stmt.where(_build_search_clause(search_q))

    risk_q = (risk or "").strip().lower()
    triage_upper = func.upper(func.coalesce(WoundAssessment.triage_level, ""))
    high_cond = or_(
        effective_score_expr >= 4,
        triage_upper.like("%CRITICAL%"),
        triage_upper.like("%URGENT%"),
        triage_upper.like("%HIGH%"),
    )
    mod_cond = and_(
        not_(high_cond),
        or_(
            effective_score_expr >= 2,
            WoundAssessment.wound_area_cm2 > 0.0,
            triage_upper.like("%MODERATE%"),
        ),
    )
    low_cond = and_(not_(high_cond), not_(mod_cond))
    if risk_q in ("critical", "high"):
        stmt = stmt.where(high_cond)
    elif risk_q == "moderate":
        stmt = stmt.where(mod_cond)
    elif risk_q == "low":
        stmt = stmt.where(low_cond)

    if verified is not None:
        stmt = stmt.where(WoundAssessment.verified_by_doctor.is_(bool(verified)))

    if reverify_only:
        stmt = stmt.where(Patient.reverification_requested.is_(True))

    effective_limit = 100 if limit is None else max(1, min(int(limit), 500))
    safe_offset = max(0, int(offset or 0))

    sort_key = (sort_by or "urgency").strip().lower()
    if sort_key == "newest":
        order_clauses = [ts_null_rank.asc(), desc(WoundAssessment.timestamp), desc(WoundAssessment.id)]
    elif sort_key == "area":
        order_clauses = [desc(WoundAssessment.wound_area_cm2), effective_score_expr.desc(), desc(WoundAssessment.id)]
    elif sort_key == "unverified":
        needs_action = case(
            (or_(WoundAssessment.verified_by_doctor.is_(False), Patient.reverification_requested.is_(True)), 0),
            else_=1,
        )
        order_clauses = [needs_action.asc(), effective_score_expr.desc(), ts_null_rank.asc(), desc(WoundAssessment.timestamp)]
    else:
        order_clauses = [effective_score_expr.desc(), ts_null_rank.asc(), desc(WoundAssessment.timestamp), desc(WoundAssessment.id)]

    stmt = stmt.order_by(*order_clauses).offset(safe_offset).limit(effective_limit)

    rows = (await db.execute(stmt)).all()
    queue: List[Dict[str, Any]] = []
    for a, scan_cnt in rows:
        item = a.to_dict()
        item["scanCount"] = int(scan_cnt or 1)
        if compact_list:
            item["mesh3d"] = {}
            raw_reverify = item.get("reverifyPhotos")
            item["reverifyPhotoCount"] = len(raw_reverify) if isinstance(raw_reverify, list) else 0
            item["reverifyPhotos"] = []
            for dup_key in ("originalImage", "aiMaskImage", "gradcamHeatmap", "gradcamOverlay"):
                item[dup_key] = ""
            if isinstance(item.get("actionPlan"), dict):
                ap_copy = dict(item["actionPlan"])
                ap_copy.pop("gradcamTelemetry", None)
                ap_copy.pop("reverifyPhotos", None)
                if isinstance(ap_copy.get("volumetricMetrology"), dict):
                    vm = dict(ap_copy["volumetricMetrology"])
                    vm.pop("mesh_3d", None)
                    vm.pop("depth_map_base64", None)
                    ap_copy["volumetricMetrology"] = vm
                item["actionPlan"] = ap_copy
        queue.append(item)

    return queue


async def count_active_triage_queue(
    db: AsyncSession,
    include_archived: bool = False,
    archived_only: bool = False,
    search: Optional[str] = None,
    risk: Optional[str] = None,
    verified: Optional[bool] = None,
    reverify_only: bool = False,
    clinic_id: Optional[str] = None,
) -> int:
    """Counts total patients matching queue filters (for X-Total-Count scale pagination)."""
    ts_null_rank = case((WoundAssessment.timestamp.is_(None), 1), else_=0)
    win_subq = (
        select(
            WoundAssessment.id.label("asmt_id"),
            WoundAssessment.patient_id.label("win_patient_id"),
            func.row_number()
            .over(
                partition_by=WoundAssessment.patient_id,
                order_by=[ts_null_rank.asc(), desc(WoundAssessment.timestamp), desc(WoundAssessment.id)],
            )
            .label("rn"),
        )
    ).subquery()

    effective_score_expr = case(
        (
            WoundAssessment.verified_by_doctor.is_(True),
            func.coalesce(WoundAssessment.final_verified_score, WoundAssessment.sinbad_score, 0),
        ),
        else_=func.coalesce(WoundAssessment.sinbad_score, 0),
    )

    stmt = (
        select(func.count())
        .select_from(WoundAssessment)
        .join(win_subq, WoundAssessment.id == win_subq.c.asmt_id)
        .join(WoundAssessment.patient)
        .where(win_subq.c.rn == 1)
    )
    if clinic_id:
        stmt = stmt.where(Patient.clinic_id == str(clinic_id).strip())
    if archived_only:
        stmt = stmt.where(Patient.is_archived.is_(True))
    elif not include_archived:
        stmt = stmt.where(Patient.is_archived.is_(False))
    search_q = (search or "").strip().lower()
    if search_q:
        stmt = stmt.where(_build_search_clause(search_q))
    risk_q = (risk or "").strip().lower()
    triage_upper = func.upper(func.coalesce(WoundAssessment.triage_level, ""))
    high_cond = or_(
        effective_score_expr >= 4,
        triage_upper.like("%CRITICAL%"),
        triage_upper.like("%URGENT%"),
        triage_upper.like("%HIGH%"),
    )
    mod_cond = and_(
        not_(high_cond),
        or_(
            effective_score_expr >= 2,
            WoundAssessment.wound_area_cm2 > 0.0,
            triage_upper.like("%MODERATE%"),
        ),
    )
    low_cond = and_(not_(high_cond), not_(mod_cond))
    if risk_q in ("critical", "high"):
        stmt = stmt.where(high_cond)
    elif risk_q == "moderate":
        stmt = stmt.where(mod_cond)
    elif risk_q == "low":
        stmt = stmt.where(low_cond)
    if verified is not None:
        stmt = stmt.where(WoundAssessment.verified_by_doctor.is_(bool(verified)))
    if reverify_only:
        stmt = stmt.where(Patient.reverification_requested.is_(True))

    return int((await db.execute(stmt)).scalar_one() or 0)


async def get_clinic_analytics_summary(
    db: AsyncSession,
    clinic_id: Optional[str] = None,
    include_archived: bool = False,
    slice_filter: str = "all",
    etiology_filter: str = "all",
) -> Dict[str, Any]:
    """
    Computes authoritative epidemiology & clinical quality metrics across ALL matching
    latest patient assessments in the database (never truncated at 100 rows).
    Uses lightweight column projections only (zero image/mesh blobs loaded).
    """
    import re as _re

    ts_null_rank = case((WoundAssessment.timestamp.is_(None), 1), else_=0)
    win_subq = (
        select(
            WoundAssessment.id.label("asmt_id"),
            func.row_number()
            .over(
                partition_by=WoundAssessment.patient_id,
                order_by=[ts_null_rank.asc(), desc(WoundAssessment.timestamp), desc(WoundAssessment.id)],
            )
            .label("rn"),
        )
    ).subquery()

    effective_score_expr = case(
        (
            WoundAssessment.verified_by_doctor.is_(True),
            func.coalesce(WoundAssessment.final_verified_score, WoundAssessment.sinbad_score, 0),
        ),
        else_=func.coalesce(WoundAssessment.sinbad_score, 0),
    )

    stmt = (
        select(
            Patient.id,
            Patient.name,
            Patient.hba1c,
            Patient.reverification_requested,
            WoundAssessment.location_label,
            WoundAssessment.site_score,
            WoundAssessment.ischemia_score,
            WoundAssessment.neuropathy_score,
            WoundAssessment.bacterial_score,
            WoundAssessment.area_score,
            WoundAssessment.depth_score,
            effective_score_expr.label("eff_sinbad"),
            WoundAssessment.wound_area_cm2,
            WoundAssessment.aruco_detected,
            WoundAssessment.infection_risk_percent,
            WoundAssessment.tissue_granulation_percent,
            WoundAssessment.tissue_slough_percent,
            WoundAssessment.tissue_necrotic_percent,
            WoundAssessment.triage_level,
            WoundAssessment.verified_by_doctor,
        )
        .select_from(WoundAssessment)
        .join(win_subq, WoundAssessment.id == win_subq.c.asmt_id)
        .join(WoundAssessment.patient)
        .where(win_subq.c.rn == 1)
    )
    if clinic_id:
        stmt = stmt.where(Patient.clinic_id == str(clinic_id).strip())
    if not include_archived:
        stmt = stmt.where(Patient.is_archived.is_(False))

    all_rows = (await db.execute(stmt)).all()
    total_base = len(all_rows)

    def _etio(r) -> str:
        n = int(r.neuropathy_score or 0) == 1
        i = int(r.ischemia_score or 0) == 1
        if n and i:
            return "neuro_ischemic"
        if n and not i:
            return "pure_neuropathic"
        if not n and i:
            return "pure_ischemic"
        return "no_deficit"

    def _is_crit(r) -> bool:
        tl = str(getattr(r, "triage_level", "") or "").upper()
        return int(r.eff_sinbad or 0) >= 4 or "CRITICAL" in tl or "URGENT" in tl or "HIGH" in tl

    sl = (slice_filter or "all").strip().lower()
    et = (etiology_filter or "all").strip().lower()
    filtered = []
    for r in all_rows:
        area = float(r.wound_area_cm2 or 0.0)
        ver = bool(r.verified_by_doctor)
        if sl == "ulcers" and area <= 0.0:
            continue
        if sl == "critical" and not _is_crit(r):
            continue
        if sl == "verified" and not ver:
            continue
        if sl == "unverified" and ver:
            continue
        if et != "all" and _etio(r) != et:
            continue
        filtered.append(r)

    count = len(filtered)
    pct = lambda n: round((n / count) * 100) if count > 0 else 0

    scores = [max(0, min(6, int(r.eff_sinbad or 0))) for r in filtered]
    mean_sinbad = f"{(sum(scores) / count):.1f}" if count > 0 else "0.0"
    areas = sorted(float(r.wound_area_cm2 or 0.0) for r in filtered)
    if count > 0:
        mid = count // 2
        med_val = areas[mid] if count % 2 == 1 else (areas[mid - 1] + areas[mid]) / 2.0
        median_area = f"{med_val:.2f}"
        mean_area = f"{(sum(areas) / count):.2f}"
    else:
        median_area = "0.00"
        mean_area = "0.00"

    verified_cnt = sum(1 for r in filtered if bool(r.verified_by_doctor))
    calibrated_cnt = sum(1 for r in filtered if bool(r.aruco_detected))
    reverify_cnt = sum(1 for r in filtered if bool(r.reverification_requested))
    unrev_crit_cnt = sum(1 for r in filtered if _is_crit(r) and not bool(r.verified_by_doctor))

    tier_low = sum(1 for s in scores if s <= 1)
    tier_mod = sum(1 for s in scores if 2 <= s <= 3)
    tier_urg = sum(1 for s in scores if 4 <= s <= 5)
    tier_crit6 = sum(1 for s in scores if s >= 6)

    histogram = [{"score": sc, "count": scores.count(sc), "pct": pct(scores.count(sc))} for sc in range(7)]

    def _factor_stat(key: str, letter: str, name: str, pred):
        matched = [max(0, min(6, int(r.eff_sinbad or 0))) for r in filtered if pred(r)]
        n = len(matched)
        return {
            "key": key,
            "letter": letter,
            "name": name,
            "count": n,
            "pct": pct(n),
            "avgSinbadWhenPresent": f"{(sum(matched) / n):.1f}" if n > 0 else "—",
        }

    factors = [
        _factor_stat("siteScore", "S", "Site (Mid / Hindfoot)", lambda r: int(r.site_score or 0) == 1),
        _factor_stat("ischemiaScore", "I", "Ischemia / PAD", lambda r: int(r.ischemia_score or 0) == 1),
        _factor_stat("neuropathyScore", "N", "Neuropathy (LOPS)", lambda r: int(r.neuropathy_score or 0) == 1),
        _factor_stat("bacterialScore", "B", "Bacterial Infection", lambda r: int(r.bacterial_score or 0) == 1),
        _factor_stat("areaScore", "A", "Area ≥ 1.0 cm²", lambda r: int(r.area_score or 0) == 1),
        _factor_stat("depthScore", "D", "Depth (Tendon / Bone)", lambda r: int(r.depth_score or 0) == 1),
    ]

    def _zone_key(loc: Optional[str], site_sc: Optional[int]) -> str:
        txt = (loc or "").lower()
        if any(k in txt for k in ("heel", "hindfoot", "calcane", "ankle")):
            return "hindfoot"
        if any(k in txt for k in ("midfoot", "arch", "instep")):
            return "midfoot"
        if any(k in txt for k in ("forefoot", "toe", "hallux", "metatarsal", "ball", "digit", "plantar")):
            return "forefoot"
        if int(site_sc or 0) == 1:
            return "hindfoot"
        return "unspecified"

    zone_labels = {
        "forefoot": "Forefoot & Toes",
        "midfoot": "Midfoot / Arch",
        "hindfoot": "Hindfoot & Heel",
        "unspecified": "Unspecified / Other",
    }
    zone_map: Dict[str, list] = {k: [] for k in zone_labels}
    for r in filtered:
        zone_map[_zone_key(r.location_label, r.site_score)].append(r)

    zones = []
    for zid, zlabel in zone_labels.items():
        zrows = zone_map[zid]
        zn = len(zrows)
        hi = sum(1 for r in zrows if int(r.eff_sinbad or 0) >= 4)
        zavg = f"{(sum(float(r.wound_area_cm2 or 0.0) for r in zrows) / zn):.2f}" if zn > 0 else "0.00"
        zones.append({
            "id": zid,
            "label": zlabel,
            "count": zn,
            "sharePct": pct(zn),
            "highRisk": hi,
            "highPct": round((hi / zn) * 100) if zn > 0 else 0,
            "avgArea": zavg,
        })

    etio_meta = [
        ("pure_neuropathic", "Pure Neuropathic", "bg-[#aceba7]", "text-[#12464e] dark:text-[#aceba7]"),
        ("neuro_ischemic", "Neuro-Ischemic", "bg-rose-500", "text-rose-600 dark:text-rose-400"),
        ("pure_ischemic", "Pure Ischemic", "bg-amber-500", "text-amber-600 dark:text-amber-400"),
        ("no_deficit", "No Deficit Recorded", "bg-slate-400", "text-slate-600 dark:text-slate-300"),
    ]
    etio_groups = []
    for eid, elabel, edot, etext in etio_meta:
        erows = [r for r in filtered if _etio(r) == eid]
        en = len(erows)
        etio_groups.append({
            "id": eid,
            "label": elabel,
            "dot": edot,
            "text": etext,
            "count": en,
            "pct": pct(en),
            "meanSinbad": f"{(sum(int(r.eff_sinbad or 0) for r in erows) / en):.1f}" if en > 0 else "—",
            "meanArea": f"{(sum(float(r.wound_area_cm2 or 0.0) for r in erows) / en):.2f}" if en > 0 else "—",
        })

    ulcer_rows = [r for r in filtered if float(r.wound_area_cm2 or 0.0) > 0.0]
    ulcer_cnt = len(ulcer_rows)
    avg_gran = round(sum(float(r.tissue_granulation_percent or 0.0) for r in ulcer_rows) / ulcer_cnt) if ulcer_cnt > 0 else 0
    avg_slough = round(sum(float(r.tissue_slough_percent or 0.0) for r in ulcer_rows) / ulcer_cnt) if ulcer_cnt > 0 else 0
    avg_necr = round(sum(float(r.tissue_necrotic_percent or 0.0) for r in ulcer_rows) / ulcer_cnt) if ulcer_cnt > 0 else 0

    hb_low = hb_elev = hb_high = hb_unk = 0
    for r in filtered:
        m = _re.search(r"(\d+(?:\.\d+)?)", str(r.hba1c or ""))
        if not m:
            hb_unk += 1
            continue
        val = float(m.group(1))
        if val <= 2.0 or val > 25.0:
            hb_unk += 1
        elif val < 7.0:
            hb_low += 1
        elif val < 9.0:
            hb_elev += 1
        else:
            hb_high += 1

    # Scatter sample (bounded to 500 points for SVG speed, preserving exact coordinates)
    scatter_points = [
        {
            "id": r.id,
            "name": r.name or r.id,
            "area": round(float(r.wound_area_cm2 or 0.0), 2),
            "sinbad": max(0, min(6, int(r.eff_sinbad or 0))),
            "inf": round(float(r.infection_risk_percent or 0.0), 1),
            "verified": bool(r.verified_by_doctor),
        }
        for r in filtered[:500]
    ]

    return {
        "totalBase": total_base,
        "count": count,
        "meanSinbad": mean_sinbad,
        "medianArea": median_area,
        "meanArea": mean_area,
        "verifiedCount": verified_cnt,
        "verifiedPct": pct(verified_cnt),
        "calibratedCount": calibrated_cnt,
        "calibratedPct": pct(calibrated_cnt),
        "reverifyCount": reverify_cnt,
        "unreviewedCriticalCount": unrev_crit_cnt,
        "tierLow": tier_low,
        "tierMod": tier_mod,
        "tierUrg": tier_urg,
        "tierCrit6": tier_crit6,
        "histogram": histogram,
        "factors": factors,
        "zones": zones,
        "etioGroups": etio_groups,
        "ulcerCount": ulcer_cnt,
        "avgGran": avg_gran,
        "avgSlough": avg_slough,
        "avgNecr": avg_necr,
        "glycemic": [
            {"label": "< 7.0% Controlled", "count": hb_low, "pct": pct(hb_low), "color": "bg-emerald-500"},
            {"label": "7.0 – 8.9% Elevated", "count": hb_elev, "pct": pct(hb_elev), "color": "bg-amber-400"},
            {"label": "≥ 9.0% Poor Control", "count": hb_high, "pct": pct(hb_high), "color": "bg-rose-500"},
            {"label": "Not Recorded", "count": hb_unk, "pct": pct(hb_unk), "color": "bg-slate-300 dark:bg-slate-700"},
        ],
        "scatterPoints": scatter_points,
    }


async def get_patient_assessment_history(
    db: AsyncSession,
    patient_id: str,
    limit: int = 30,
) -> List[Dict[str, Any]]:
    """Returns chronological scan history (newest first) for a single patient."""
    pid_norm = (patient_id or "").strip().lower()
    if not pid_norm:
        return []
    stmt = (
        select(WoundAssessment)
        .options(
            selectinload(WoundAssessment.patient),
            selectinload(WoundAssessment.validation),
        )
        .where(func.lower(func.trim(WoundAssessment.patient_id)) == pid_norm)
        .order_by(
            case((WoundAssessment.timestamp.is_(None), 1), else_=0).asc(),
            desc(WoundAssessment.timestamp),
            desc(WoundAssessment.id),
        )
        .limit(max(1, min(limit, 100)))
    )
    result = await db.execute(stmt)
    rows = result.scalars().all()
    total = len(rows)
    history = []
    for idx, a in enumerate(rows):
        d = a.to_dict()
        d["scanCount"] = total
        d["visitNumber"] = total - idx
        history.append(d)
    return history


async def get_patient_latest_assessment(db: AsyncSession, patient_id: str) -> Optional[WoundAssessment]:
    """Retrieve the most recent assessment for a given patient (case-insensitive)."""
    pid_norm = (patient_id or "").strip().lower()
    if not pid_norm:
        return None
    stmt = (
        select(WoundAssessment)
        .options(
            selectinload(WoundAssessment.patient),
            selectinload(WoundAssessment.validation),
        )
        .where(func.lower(func.trim(WoundAssessment.patient_id)) == pid_norm)
        .order_by(
            case((WoundAssessment.timestamp.is_(None), 1), else_=0).asc(),
            desc(WoundAssessment.timestamp),
            desc(WoundAssessment.id),
        )
        .limit(1)
    )
    result = await db.execute(stmt)
    return result.scalar_one_or_none()


async def get_assessment_by_id(db: AsyncSession, assessment_id: str) -> Optional[WoundAssessment]:
    """Retrieve an assessment by its primary key ID (case-insensitive) with patient eager loaded."""
    asmt_norm = (assessment_id or "").strip().lower()
    if not asmt_norm:
        return None
    stmt = (
        select(WoundAssessment)
        .options(
            selectinload(WoundAssessment.patient),
            selectinload(WoundAssessment.validation),
        )
        .where(func.lower(func.trim(WoundAssessment.id)) == asmt_norm)
    )
    result = await db.execute(stmt)
    return result.scalar_one_or_none()


async def create_wound_assessment(db: AsyncSession, patient: Patient, data: dict) -> WoundAssessment:
    """Persist a newly computed clinical wound assessment entity with unified assessment_id support."""
    sinbad_val = data.get("sinbadScore")
    if sinbad_val is None:
        sinbad_val = data.get("calculatedSinbad", 0)

    tissue_dict = data.get("tissueBreakdown") or {}
    gran_pct = _coalesce(data.get("granulationPct"), data.get("tissueGranulation"), tissue_dict.get("granulation"), default=0.0)
    slough_pct = _coalesce(data.get("sloughPct"), data.get("tissueSlough"), tissue_dict.get("slough"), default=0.0)
    necrotic_pct = _coalesce(data.get("necroticPct"), data.get("tissueNecrotic"), tissue_dict.get("necrotic"), default=0.0)

    explicit_id = str(data.get("assessmentId") or data.get("assessment_id") or "").strip()
    assessment_pk = explicit_id[:36] if explicit_id else str(uuid.uuid4())

    triage_raw = data.get("urgencyLevel") or data.get("riskCategory") or data.get("triageLevel", "MODERATE RISK")

    assessment = WoundAssessment(
        id=assessment_pk,
        patient=patient,
        location_label=_trunc(data.get("locationLabel") or data.get("location_label"), 128, "Right Plantar Hindfoot / Heel"),
        site_score=int(data.get("siteScore", 0) or 0),
        ischemia_score=int(data.get("ischemiaScore", 0) or 0),
        neuropathy_score=int(data.get("neuropathyScore", 0) or 0),
        bacterial_score=int(data.get("bacterialScore", 0) or 0),
        area_score=int(data.get("areaScore", 0) or 0),
        depth_score=int(data.get("depthScore", 0) or 0),
        sinbad_score=int(sinbad_val),
        wound_area_cm2=float(_coalesce(data.get("woundAreaCm2"), default=0.0)),
        aruco_calibration=float(_coalesce(data.get("arucoCalibration"), default=42.0)),
        aruco_detected=bool(data.get("arucoDetected", True)),
        infection_risk_percent=float(_coalesce(data.get("infectionRiskPercent"), default=0.0)),
        convnext_confidence=float(_coalesce(data.get("convnextConfidence"), data.get("confidenceScore"), default=0.0)),
        tissue_granulation_percent=float(gran_pct),
        tissue_slough_percent=float(slough_pct),
        tissue_necrotic_percent=float(necrotic_pct),
        original_image=data.get("image") or data.get("originalImage"),
        mask_image=data.get("maskImage") or data.get("aiMaskImage"),
        healing_estimate_weeks=_trunc(data.get("healingEstimateWeeks"), 64, "8 - 12 Weeks"),
        triage_level=_trunc(triage_raw, 64, "MODERATE RISK"),
        triage_color=_trunc(data.get("triageColor"), 32, "#f59e0b"),
        triage_bg=_trunc(data.get("triageBg"), 32, "#fffbeb"),
        radar_data=data.get("radarData"),
        trajectory_data=data.get("trajectoryData"),
        action_plan=data.get("aiAnalysis") or data.get("actionPlan"),
    )
    db.add(assessment)
    await db.flush()
    return assessment


async def verify_patient_assessment(
    db: AsyncSession,
    patient_id: str,
    assessment_id: Optional[str] = None,
    final_score: Optional[int] = None,
    verified_site: Optional[bool] = None,
    verified_ischemia: Optional[bool] = None,
    verified_neuropathy: Optional[bool] = None,
    verified_bacterial: Optional[bool] = None,
    verified_area: Optional[bool] = None,
    verified_depth: Optional[bool] = None,
    doctor_notes: Optional[str] = None,
    physician_name: Optional[str] = "Attending Physician",
    physician_id: Optional[str] = "ATTENDING",
    review_status: Optional[str] = "Reviewed & Prescribed",
    prescriptions: Optional[list] = None,
    precautions: Optional[list] = None,
    follow_up_date: Optional[str] = None,
    call_back_days: Optional[int] = None,
) -> Optional[WoundAssessment]:
    """Records physician digital validation sign-off and clinical prescriptions in the database."""
    pid_norm = (patient_id or "").strip().lower()
    assessment = None
    if assessment_id and assessment_id.strip():
        candidate = await get_assessment_by_id(db, assessment_id)
        if candidate and str(candidate.patient_id or "").strip().lower() == pid_norm:
            assessment = candidate
    if not assessment:
        assessment = await get_patient_latest_assessment(db, patient_id)
    if not assessment:
        return None

    # Preserve existing clinical factor scores when not explicitly overridden by the physician
    resolved_site = bool(verified_site) if verified_site is not None else bool(assessment.site_score == 1)
    resolved_ischemia = bool(verified_ischemia) if verified_ischemia is not None else bool(assessment.ischemia_score == 1)
    resolved_neuropathy = bool(verified_neuropathy) if verified_neuropathy is not None else bool(assessment.neuropathy_score == 1)
    resolved_bacterial = bool(verified_bacterial) if verified_bacterial is not None else bool(assessment.bacterial_score == 1)
    resolved_area = bool(verified_area) if verified_area is not None else bool(assessment.area_score == 1)
    resolved_depth = bool(verified_depth) if verified_depth is not None else bool(assessment.depth_score == 1)

    assessment.site_score = 1 if resolved_site else 0
    assessment.ischemia_score = 1 if resolved_ischemia else 0
    assessment.neuropathy_score = 1 if resolved_neuropathy else 0
    assessment.bacterial_score = 1 if resolved_bacterial else 0
    assessment.area_score = 1 if resolved_area else 0
    assessment.depth_score = 1 if resolved_depth else 0

    recomputed_score = (
        assessment.site_score
        + assessment.ischemia_score
        + assessment.neuropathy_score
        + assessment.bacterial_score
        + assessment.area_score
        + assessment.depth_score
    )
    resolved_score = max(0, min(6, int(final_score))) if final_score is not None else recomputed_score

    # Preserve original AI assessment.sinbad_score; store physician-verified score in final_verified_score
    assessment.verified_by_doctor = True
    assessment.doctor_verification_notes = doctor_notes
    assessment.final_verified_score = resolved_score

    safe_phys_id = _trunc(physician_id, 64, "ATTENDING")
    safe_phys_name = _trunc(physician_name, 128, "Attending Physician")

    plan = dict(assessment.action_plan) if isinstance(assessment.action_plan, dict) else {}
    orig_area = float(plan.get("originalAiWoundAreaCm2") if plan.get("originalAiWoundAreaCm2") is not None else (assessment.wound_area_cm2 or 0.0))
    plan.setdefault("originalAiWoundAreaCm2", orig_area)
    plan.setdefault(
        "originalAiTissues",
        {
            "granulation": float(assessment.tissue_granulation_percent or 0.0),
            "slough": float(assessment.tissue_slough_percent or 0.0),
            "necrotic": float(assessment.tissue_necrotic_percent or 0.0),
        },
    )
    orig_wound = orig_area > 0.0
    doctor_confirmed_ulcer_flag = bool(
        assessment.area_score == 1
        or assessment.depth_score == 1
        or assessment.site_score == 1
        or assessment.bacterial_score == 1
    )
    doctor_cleared_ulcer = bool(orig_wound and resolved_score == 0 and not doctor_confirmed_ulcer_flag)
    if doctor_cleared_ulcer:
        assessment.wound_area_cm2 = 0.0
        assessment.tissue_granulation_percent = 0.0
        assessment.tissue_slough_percent = 0.0
        assessment.tissue_necrotic_percent = 0.0
        plan["doctorClearedUlcer"] = True
        plan["doctorConfirmedUlcerOverride"] = False
        plan["doctorOverrideSummary"] = (
            f"Clinician Overrode AI Screening to LOW RISK (SINBAD 0/6) — active ulcer ruled out by {safe_phys_name}."
        )
        wound_present = False
    elif (not orig_wound) and doctor_confirmed_ulcer_flag:
        plan["doctorClearedUlcer"] = False
        plan["doctorConfirmedUlcerOverride"] = True
        plan["doctorOverrideSummary"] = (
            f"Clinician Overrode AI Screening to SINBAD {resolved_score}/6 — active clinical involvement confirmed by {safe_phys_name}."
        )
        wound_present = True
    else:
        plan["doctorClearedUlcer"] = False
        plan["doctorConfirmedUlcerOverride"] = False
        wound_present = bool(orig_wound or doctor_confirmed_ulcer_flag)
        if int(assessment.sinbad_score or 0) != resolved_score:
            plan["doctorOverrideSummary"] = (
                f"Clinician adjusted SINBAD from {int(assessment.sinbad_score or 0)}/6 to {resolved_score}/6."
            )

    triage_level, triage_color, triage_bg, healing_weeks = compute_verified_triage_metadata(
        resolved_score,
        wound_present=wound_present,
        necrotic_pct=float(assessment.tissue_necrotic_percent or 0.0),
        area_cm2=float(assessment.wound_area_cm2 or 0.0),
        aruco_detected=bool(assessment.aruco_detected),
    )
    assessment.triage_level = triage_level
    assessment.triage_color = triage_color
    assessment.triage_bg = triage_bg
    assessment.healing_estimate_weeks = healing_weeks

    # Synchronize wound_assessments.action_plan headline & verification metadata so
    # GET /patients/{id} and FHIR DiagnosticReport.conclusion never emit stale pre-override headlines
    new_headline = _verified_headline_for_sinbad(resolved_score, triage_level)
    plan["headline"] = new_headline
    plan["triageLevel"] = triage_level
    plan["verifiedByDoctor"] = True
    plan["doctorVerifiedScore"] = resolved_score
    if isinstance(plan.get("protocol"), dict):
        proto = dict(plan["protocol"])
        proto["recommendation"] = new_headline
        proto["medications"] = prescriptions or []
        if doctor_notes is not None:
            proto["doctorFeedback"] = doctor_notes
        plan["protocol"] = proto
    assessment.action_plan = plan
    flag_modified(assessment, "action_plan")

    # Clear pending patient re-verification flag & resolve ReverificationRequest audit rows
    if assessment.patient:
        assessment.patient.reverification_requested = False
    await db.execute(
        update(ReverificationRequest)
        .where(
            func.lower(func.trim(ReverificationRequest.patient_id)) == str(assessment.patient_id or "").strip().lower(),
            ReverificationRequest.status == "PENDING",
        )
        .values(status="RESOLVED")
    )

    # Insert or update PhysicianValidation record
    existing_stmt = select(PhysicianValidation).where(PhysicianValidation.assessment_id == assessment.id)
    existing_res = await db.execute(existing_stmt)
    validation = existing_res.scalar_one_or_none()

    safe_rev_status = _trunc(review_status, 64, "Reviewed & Prescribed")
    safe_followup = _trunc(follow_up_date, 32) if follow_up_date else None

    if validation:
        validation.physician_id = safe_phys_id
        validation.physician_name = safe_phys_name
        validation.verified_at = datetime.now(timezone.utc)
        validation.verified_ischemia = resolved_ischemia
        validation.verified_depth = resolved_depth
        validation.final_verified_score = resolved_score
        validation.doctor_notes = doctor_notes
        validation.review_status = safe_rev_status
        validation.prescriptions = prescriptions or []
        validation.precautions = precautions or []
        validation.follow_up_date = safe_followup
        validation.call_back_days = call_back_days
    else:
        validation = PhysicianValidation(
            assessment=assessment,
            physician_id=safe_phys_id,
            physician_name=safe_phys_name,
            verified_at=datetime.now(timezone.utc),
            verified_ischemia=resolved_ischemia,
            verified_depth=resolved_depth,
            final_verified_score=resolved_score,
            doctor_notes=doctor_notes,
            review_status=safe_rev_status,
            prescriptions=prescriptions or [],
            precautions=precautions or [],
            follow_up_date=safe_followup,
            call_back_days=call_back_days,
        )
        db.add(validation)

    await db.flush()
    return assessment
