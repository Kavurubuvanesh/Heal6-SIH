import base64
import json
import os
import threading
from io import BytesIO
from typing import Tuple
from xml.sax.saxutils import escape as _xml_escape
from reportlab.lib import colors
from reportlab.pdfbase import pdfmetrics
from reportlab.pdfbase.ttfonts import TTFont


def _esc(val) -> str:
    return _xml_escape(str(val if val is not None else '—'))


_FONT_CACHE: Tuple[str, str] | None = None
_FONT_LOCK = threading.Lock()


def _resolve_unicode_fonts() -> Tuple[str, str]:
    """Registers a Latin-inclusive Unicode TrueType font pair cleanly across Linux, Windows, and macOS."""
    global _FONT_CACHE
    with _FONT_LOCK:
        if _FONT_CACHE is not None:
            return _FONT_CACHE

        candidates = [
            # Linux: FreeSans includes full Latin + Devanagari + Bengali + Odia + symbols (²/³/₹)
            (
                "Heal6FreeSans",
                "/usr/share/fonts/truetype/freefont/FreeSans.ttf",
                None,
                "/usr/share/fonts/truetype/freefont/FreeSansBold.ttf",
                None,
            ),
            # Linux fallback: DejaVuSans includes complete Latin + math symbols (never script-only Devanagari)
            (
                "Heal6DejaVu",
                "/usr/share/fonts/truetype/dejavu/DejaVuSans.ttf",
                None,
                "/usr/share/fonts/truetype/dejavu/DejaVuSans-Bold.ttf",
                None,
            ),
            (
                "Heal6NotoSansLatin",
                "/usr/share/fonts/truetype/noto/NotoSans-Regular.ttf",
                None,
                "/usr/share/fonts/truetype/noto/NotoSans-Bold.ttf",
                None,
            ),
            # Windows (Nirmala UI covers Devanagari + Odia + Latin + Rupee symbol)
            (
                "Heal6Nirmala",
                r"C:\Windows\Fonts\Nirmala.ttc",
                0,
                r"C:\Windows\Fonts\Nirmala.ttc",
                1,
            ),
            (
                "Heal6Arial",
                r"C:\Windows\Fonts\arial.ttf",
                None,
                r"C:\Windows\Fonts\arialbd.ttf",
                None,
            ),
        ]

        for fam, reg_path, reg_idx, bold_path, bold_idx in candidates:
            if not os.path.exists(reg_path):
                continue
            try:
                reg_name = f"{fam}-Regular"
                bold_name = f"{fam}-Bold"
                if reg_name not in pdfmetrics.getRegisteredFontNames():
                    if reg_idx is not None:
                        pdfmetrics.registerFont(TTFont(reg_name, reg_path, subfontIndex=reg_idx))
                    else:
                        pdfmetrics.registerFont(TTFont(reg_name, reg_path))
                if bold_path and os.path.exists(bold_path):
                    if bold_name not in pdfmetrics.getRegisteredFontNames():
                        if bold_idx is not None:
                            pdfmetrics.registerFont(TTFont(bold_name, bold_path, subfontIndex=bold_idx))
                        else:
                            pdfmetrics.registerFont(TTFont(bold_name, bold_path))
                else:
                    bold_name = reg_name
                pdfmetrics.registerFontFamily(
                    reg_name,
                    normal=reg_name,
                    bold=bold_name,
                    italic=reg_name,
                    boldItalic=bold_name,
                )
                _FONT_CACHE = (reg_name, bold_name)
                return _FONT_CACHE
            except Exception:
                continue

        _FONT_CACHE = ("Helvetica", "Helvetica-Bold")
        return _FONT_CACHE


from reportlab.lib.enums import TA_CENTER
from reportlab.lib.pagesizes import A4
from reportlab.lib.styles import getSampleStyleSheet, ParagraphStyle
from reportlab.lib.units import cm
from reportlab.platypus import (
    SimpleDocTemplate,
    Paragraph,
    Spacer,
    Table,
    TableStyle,
    Image as RLImage,
    PageBreak
)
from PIL import Image, ImageOps


def _img(path: str | None, max_w=16 * cm, max_h=8.5 * cm):
    if not path:
        return None
    try:
        with Image.open(path) as raw_im:
            im = ImageOps.exif_transpose(raw_im).convert('RGB')
            src_w, src_h = im.size
            if src_w <= 0 or src_h <= 0:
                return None
            scale = min(max_w / float(src_w), max_h / float(src_h), 1.0)
            disp_w = src_w * scale
            disp_h = src_h * scale
            # Keep ~150+ DPI pixel density inside ReportLab points
            im.thumbnail((int(max_w * 2), int(max_h * 2)), Image.Resampling.LANCZOS)
            buf = BytesIO()
            im.save(buf, format='JPEG', quality=88)
            buf.seek(0)
            return RLImage(buf, width=disp_w, height=disp_h)
    except Exception:
        return None


def _base64_img(value: str | None, max_w=16 * cm, max_h=8.0 * cm):
    if not value:
        return None
    try:
        if ',' in value:
            value = value.split(',', 1)[1]
        raw = base64.b64decode(value)
        with Image.open(BytesIO(raw)) as raw_im:
            im = ImageOps.exif_transpose(raw_im)
            src_w, src_h = im.size
            if src_w <= 0 or src_h <= 0:
                return None
            scale = min(max_w / float(src_w), max_h / float(src_h), 1.0)
            disp_w = src_w * scale
            disp_h = src_h * scale
            im.thumbnail((int(max_w * 2), int(max_h * 2)), Image.Resampling.LANCZOS)
            buf = BytesIO()
            im.save(buf, format='PNG')
            buf.seek(0)
            return RLImage(buf, width=disp_w, height=disp_h)
    except Exception:
        return None


def build_pdf(output_path: str, report: dict, image_path: str | None):
    doc = SimpleDocTemplate(
        output_path,
        pagesize=A4,
        rightMargin=1.4 * cm,
        leftMargin=1.4 * cm,
        topMargin=1.2 * cm,
        bottomMargin=1.2 * cm
    )
    font_reg, font_bold = _resolve_unicode_fonts()
    styles = getSampleStyleSheet()
    styles['BodyText'].fontName = font_reg
    styles['BodyText'].wordWrap = 'LTR'
    styles.add(ParagraphStyle(
        name='HealTitle',
        parent=styles['Title'],
        fontName=font_bold,
        textColor=colors.HexColor('#015B7E'),
        fontSize=21,
        leading=25,
        alignment=TA_CENTER,
        spaceAfter=8
    ))
    styles.add(ParagraphStyle(
        name='H6',
        parent=styles['Heading2'],
        fontName=font_bold,
        textColor=colors.HexColor('#015B7E'),
        fontSize=13,
        leading=16,
        spaceBefore=8,
        spaceAfter=5
    ))
    styles.add(ParagraphStyle(
        name='Small',
        parent=styles['BodyText'],
        fontName=font_reg,
        fontSize=8.5,
        leading=11,
        textColor=colors.HexColor('#5E7181')
    ))
    cell_style = ParagraphStyle(
        name='HealCell',
        parent=styles['BodyText'],
        fontName=font_reg,
        fontSize=8.5,
        leading=11,
        textColor=colors.HexColor('#0F172A'),
    )
    cell_bold_style = ParagraphStyle(
        name='HealCellBold',
        parent=cell_style,
        fontName=font_bold,
    )

    rep_num = report.get('reportNumber') or report.get('report_number') or '—'
    asmt_id = report.get('assessmentId') or report.get('assessment_id') or '—'
    pat_id = report.get('patientIdentifier') or report.get('patient_id') or '—'

    # Resolve Physician Verification & Referrals upfront so Page 1 can display an authoritative banner
    doc_rev = None
    referrals_list = list(report.get('vascularReferrals') or [])
    try:
        from app.db.patient_db import fetchall, fetchone
        row = None
        gen_at = str(report.get('generatedAt') or '')
        if rep_num != '—':
            row = fetchone(
                "SELECT * FROM doctor_reviews WHERE UPPER(report_number) = UPPER(?) AND review_status != 'SUPERSEDED' ORDER BY id DESC LIMIT 1",
                (rep_num,)
            )
        if not row and pat_id != '—' and gen_at:
            row = fetchone(
                "SELECT * FROM doctor_reviews WHERE LOWER(TRIM(patient_identifier)) = LOWER(TRIM(?)) AND (report_number IS NULL OR report_number = '') AND review_status != 'SUPERSEDED' AND created_at >= ? ORDER BY id DESC LIMIT 1",
                (pat_id, gen_at)
            )
        if row:
            doc_rev = dict(row)
            if doc_rev.get('prescriptions_json'):
                doc_rev['prescriptions'] = json.loads(doc_rev['prescriptions_json'])
            if doc_rev.get('precautions_json'):
                doc_rev['precautions'] = json.loads(doc_rev['precautions_json'])
        if not referrals_list and pat_id != '—':
            ref_rows = fetchall(
                "SELECT referral_code, department_label, priority, physician_name, clinical_notes, created_at FROM vascular_referrals WHERE LOWER(TRIM(patient_id)) = LOWER(TRIM(?)) ORDER BY id DESC LIMIT 10",
                (pat_id,)
            )
            referrals_list = [dict(r) for r in ref_rows]
    except Exception:
        pass

    if not doc_rev and isinstance(report.get('doctorReview'), dict):
        dr_fb = report['doctorReview']
        doc_rev = {
            'physician_name': dr_fb.get('physicianName', 'Attending Physician'),
            'review_status': dr_fb.get('reviewStatus', 'Reviewed & Prescribed'),
            'doctor_notes': dr_fb.get('doctorNotes', ''),
            'prescriptions': dr_fb.get('prescriptions') or [],
            'precautions': dr_fb.get('precautions') or [],
            'follow_up_date': dr_fb.get('followUpDate'),
            'created_at': dr_fb.get('verifiedAt'),
        }

    is_verified_report = bool(doc_rev or report.get('verifiedByDoctor'))

    story = [
        Paragraph('Heal6 Clinical Screening &amp; Decision-Support Report', styles['HealTitle']),
        Paragraph('Diabetic Foot Risk Screening &amp; SINBAD Protocol Summary — Screening Aid Only (Not a Standalone Medical Diagnosis)', styles['Small']),
        Spacer(1, 5)
    ]

    if is_verified_report:
        phys_label = (doc_rev or {}).get('physician_name') or report.get('reviewingPhysician') or 'Attending Physician'
        ver_ts = (doc_rev or {}).get('created_at') or (report.get('doctorReview') or {}).get('verifiedAt') or 'Recorded'
        banner_para = Paragraph(
            f"<b>PHYSICIAN VERIFIED CLINICAL REPORT</b> &nbsp;|&nbsp; Signed by {_esc(phys_label)} ({_esc(str(ver_ts)[:19])})",
            ParagraphStyle(name='BannerOk', parent=cell_style, textColor=colors.HexColor('#065F46'))
        )
        banner_bg = '#ECFDF5'
        banner_border = '#10B981'
    else:
        banner_para = Paragraph(
            "<b>PRELIMINARY AI SCREENING REPORT — UNVERIFIED BY ATTENDING PHYSICIAN</b> (Assistive Decision-Support Only)",
            ParagraphStyle(name='BannerWarn', parent=cell_style, textColor=colors.HexColor('#92400E'))
        )
        banner_bg = '#FFFBEB'
        banner_border = '#F59E0B'

    banner_tbl = Table([[banner_para]], colWidths=[17.2 * cm])
    banner_tbl.setStyle(TableStyle([
        ('BACKGROUND', (0, 0), (-1, -1), colors.HexColor(banner_bg)),
        ('BOX', (0, 0), (-1, -1), 1.0, colors.HexColor(banner_border)),
        ('LEFTPADDING', (0, 0), (-1, -1), 8),
        ('RIGHTPADDING', (0, 0), (-1, -1), 8),
        ('TOPPADDING', (0, 0), (-1, -1), 5),
        ('BOTTOMPADDING', (0, 0), (-1, -1), 5),
    ]))
    story += [banner_tbl, Spacer(1, 6)]

    story += [
        Paragraph(f"<b>Report Identifier:</b> {_esc(rep_num)} &nbsp;&nbsp;|&nbsp;&nbsp; <b>Patient ID:</b> {_esc(pat_id)}", styles['BodyText']),
        Paragraph(f"<b>Assessment ID:</b> {_esc(asmt_id)}", styles['BodyText']),
        Paragraph(f"<b>Generated At:</b> {_esc(report.get('generatedAt', '—'))}", styles['BodyText']),
        Spacer(1, 6)
    ]

    profile = report.get('profile') or {}
    story += [Paragraph('Patient Profile & Baseline', styles['H6'])]

    def _fmt_opt(val, suffix: str = '') -> str:
        if val in (None, '', '—'):
            return '—'
        return f"{val}{suffix}"

    prev_ulcer_raw = profile.get('previousUlcer')
    prev_ulcer_str = 'Yes' if prev_ulcer_raw is True else ('No' if prev_ulcer_raw is False else '—')
    raw_p_rows = [
        ['Name', _fmt_opt(profile.get('name')), 'Age', _fmt_opt(profile.get('age'))],
        ['Gender', _fmt_opt(profile.get('gender')), 'DOB', _fmt_opt(profile.get('dateOfBirth'))],
        ['Height', _fmt_opt(profile.get('heightCm'), ' cm'), 'Weight', _fmt_opt(profile.get('weightKg'), ' kg')],
        ['Diabetes Type', _fmt_opt(profile.get('diabetesType')), 'HbA1c / Duration', f"{_fmt_opt(profile.get('hba1c'))} ({_fmt_opt(profile.get('diabetesDurationYears'), ' yrs')})"],
        ['Previous Ulcer', prev_ulcer_str, 'Blood Group', _fmt_opt(profile.get('bloodGroup'))],
        ['Allergies', _fmt_opt(profile.get('allergies')), 'Phone', _fmt_opt(profile.get('phone'))],
    ]
    p_rows = [
        [
            Paragraph(_esc(k1), cell_bold_style),
            Paragraph(_esc(v1), cell_style),
            Paragraph(_esc(k2), cell_bold_style),
            Paragraph(_esc(v2), cell_style),
        ]
        for k1, v1, k2, v2 in raw_p_rows
    ]
    t = Table(p_rows, colWidths=[3.1 * cm, 5.2 * cm, 3.1 * cm, 5.2 * cm])
    t.setStyle(TableStyle([
        ('GRID', (0, 0), (-1, -1), 0.35, colors.HexColor('#DCEAF0')),
        ('BACKGROUND', (0, 0), (0, -1), colors.HexColor('#EEF7FA')),
        ('BACKGROUND', (2, 0), (2, -1), colors.HexColor('#EEF7FA')),
        ('FONTNAME', (0, 0), (-1, -1), font_reg),
        ('FONTNAME', (0, 0), (0, -1), font_bold),
        ('FONTNAME', (2, 0), (2, -1), font_bold),
        ('FONTSIZE', (0, 0), (-1, -1), 8.5),
        ('VALIGN', (0, 0), (-1, -1), 'TOP'),
        ('LEFTPADDING', (0, 0), (-1, -1), 5),
        ('RIGHTPADDING', (0, 0), (-1, -1), 5)
    ]))
    story += [t]

    story += [Paragraph('Screening Summary, 3D Volumetric Depth & AI Biomarkers', styles['H6'])]
    b = report.get('sinbadBreakdown') or {}
    d = report.get('aiDiagnostics') or {}
    vol = d.get('volumetric') or {}

    area_val = float(d.get('calculatedAreaCm2', 0.0) or 0.0)
    doctor_cleared = bool(d.get('doctorClearedUlcer'))
    doctor_confirmed = bool(d.get('doctorConfirmedUlcerOverride'))
    is_intact = (
        True
        if doctor_cleared
        else (
            False
            if doctor_confirmed
            else ((d.get('woundDetected') is False) if ('woundDetected' in d) else (area_val <= 0.0))
        )
    )
    max_depth = 0.0 if (is_intact or (doctor_confirmed and area_val <= 0.0)) else float(vol.get('max_depth_mm', 0.0) or 0.0)
    mean_depth = 0.0 if (is_intact or (doctor_confirmed and area_val <= 0.0)) else float(vol.get('mean_depth_mm', 0.0) or 0.0)
    volume_cm3 = 0.0 if (is_intact or (doctor_confirmed and area_val <= 0.0)) else float(vol.get('wound_volume_cm3', 0.0) or 0.0)
    major_cm = 0.0 if (is_intact or (doctor_confirmed and area_val <= 0.0)) else float(d.get('majorAxisCm', vol.get('major_axis_cm', 0.0)) or 0.0)
    minor_cm = 0.0 if (is_intact or (doctor_confirmed and area_val <= 0.0)) else float(d.get('minorAxisCm', vol.get('minor_axis_cm', 0.0)) or 0.0)
    depth_class = (
        'Intact Epithelium (0.0 mm)'
        if is_intact
        else (
            'Clinician Confirmed — Bedside Depth Exam Required'
            if (doctor_confirmed and area_val <= 0.0)
            else str(vol.get('depth_classification', 'Superficial Dermal Ulcer'))
        )
    )
    loc_label = report.get('locationLabel') or ('Plantar Hindfoot / Midfoot' if b.get('siteScore') == 1 else 'Plantar Forefoot')
    ulcer_prob_pct = d.get('ulcerProbabilityPercent')

    caliper_str = f"  |  Calipers: {major_cm:.1f} x {minor_cm:.1f} cm" if (not is_intact and major_cm > 0) else ""
    if doctor_cleared:
        area_display = "0.00 cm² (Active ulcer ruled out by physician)"
    elif doctor_confirmed and area_val <= 0.0:
        area_display = "Clinician-confirmed involvement (confirm dimensions at bedside)"
    elif is_intact:
        area_display = "0.00 cm² (Intact skin)"
    else:
        area_display = f"{area_val:.2f} cm² ({'ArUco Calibrated' if d.get('arucoDetected') else 'Uncalibrated Estimate'}){caliper_str}"
    raw_summary = [
        ['Triage Severity', report.get('riskLevel') or report.get('severityTier', '—')],
        ['SINBAD Score', f"{b.get('totalScore', '—')} / {b.get('maxPossibleScore', 6)}"],
        ['Anatomical Wound Site', str(loc_label)],
        ['Visual Ulcer Classification', str(d.get('task1Classification', '—'))],
        *(
            [['Physician Override Note', str(d['doctorOverrideSummary'])]]
            if d.get('doctorOverrideSummary')
            else []
        ),
        ['Ulcer Probability / Confidence', f"Ulcer Signal: {ulcer_prob_pct if ulcer_prob_pct is not None else '—'}%  |  Confidence: {d.get('convnextConfidence', '—')}%"],
        ['Visual Biofilm / Infection Cue', f"{d.get('biofilmSignalPercent', d.get('infectionRiskPercent', '—'))}% ({'Clinically reported SINBAD B=1' if b.get('infectionScore') == 1 else 'Confirm clinically'})"],
        ['Wound Surface Area', area_display],
        ['Estimated Depth (2D Visual Heuristic)', f"~{max_depth:.2f} mm ({depth_class}) — Not hardware LiDAR"],
        ['Estimated Volume (2D Visual Heuristic)', f"Mean: ~{mean_depth:.2f} mm  |  Est. Volume: ~{volume_cm3:.3f} cm³"],
        ['Spatial Calibration Status', 'Calibrated (25mm ArUco Marker)' if d.get('arucoDetected') else f"Uncalibrated ({d.get('pixelsPerCm', 42.0)} px/cm fallback — confirm physically)"],
    ]
    summary = [
        [Paragraph(_esc(k), cell_bold_style), Paragraph(_esc(v), cell_style)]
        for k, v in raw_summary
    ]
    st = Table(summary, colWidths=[6.2 * cm, 11 * cm])
    st.setStyle(TableStyle([
        ('GRID', (0, 0), (-1, -1), 0.35, colors.HexColor('#DCEAF0')),
        ('BACKGROUND', (0, 0), (0, -1), colors.HexColor('#EEF7FA')),
        ('FONTNAME', (0, 0), (0, -1), font_bold),
        ('FONTSIZE', (0, 0), (-1, -1), 8.5),
        ('VALIGN', (0, 0), (-1, -1), 'TOP'),
        ('LEFTPADDING', (0, 0), (-1, -1), 5)
    ]))
    story += [st]

    # Compact side-by-side image gallery prevents overflowing Page 1 right before the PageBreak
    im = _img(image_path, max_w=8.2 * cm, max_h=5.8 * cm)
    cropped_b64 = d.get('croppedImageBase64')
    c_im = _base64_img(cropped_b64, max_w=8.2 * cm, max_h=5.8 * cm) if (cropped_b64 and not is_intact) else None

    if im and c_im:
        story += [
            Paragraph('Captured Wound Photograph &amp; Focused ROI', styles['H6']),
            Table(
                [
                    [Paragraph('Captured Photograph', cell_bold_style), Paragraph('Focused Wound ROI', cell_bold_style)],
                    [im, c_im],
                ],
                colWidths=[8.6 * cm, 8.6 * cm],
                style=TableStyle([
                    ('GRID', (0, 0), (-1, -1), 0.35, colors.HexColor('#DCEAF0')),
                    ('BACKGROUND', (0, 0), (-1, 0), colors.HexColor('#EEF7FA')),
                    ('ALIGN', (0, 0), (-1, -1), 'CENTER'),
                    ('VALIGN', (0, 1), (-1, 1), 'MIDDLE'),
                ])
            ),
            Spacer(1, 4),
        ]
    elif im:
        story += [Paragraph('Captured Wound Photograph', styles['H6']), im, Spacer(1, 4)]
    else:
        story += [Paragraph('Captured Wound Photograph', styles['H6']), Paragraph('Captured image could not be embedded.', styles['Small'])]

    tissue = d.get('tissueBreakdown') or {}
    if tissue:
        gran_str = '0.0% (100% Intact Skin)' if is_intact else f"{tissue.get('granulation', 0)}%"
        slough_str = '0.0%' if is_intact else f"{tissue.get('slough', 0)}%"
        necr_str = '0.0%' if is_intact else f"{tissue.get('necrotic', 0)}%"
        seg_label = (
            'UNet++ 4-Class Tissue Composition Breakdown'
            if d.get('segmentationModel', 'sota_unetplusplus') == 'sota_unetplusplus'
            else 'Attention U-Net + CIELAB Tissue Composition Breakdown'
        )
        story += [
            Paragraph(seg_label, styles['H6']),
            Table(
                [
                    [Paragraph('Granulation / Epithelium', cell_bold_style), Paragraph('Slough (Fibrinous)', cell_bold_style), Paragraph('Necrotic (Eschar)', cell_bold_style)],
                    [Paragraph(_esc(gran_str), cell_style), Paragraph(_esc(slough_str), cell_style), Paragraph(_esc(necr_str), cell_style)]
                ],
                colWidths=[5.7 * cm] * 3,
                style=TableStyle([
                    ('GRID', (0, 0), (-1, -1), 0.35, colors.HexColor('#DCEAF0')),
                    ('BACKGROUND', (0, 0), (-1, 0), colors.HexColor('#EEF7FA')),
                    ('ALIGN', (0, 0), (-1, -1), 'CENTER'),
                    ('FONTNAME', (0, 0), (-1, 0), font_bold),
                    ('FONTNAME', (0, 1), (-1, -1), font_reg),
                    ('FONTSIZE', (0, 0), (-1, -1), 8.5)
                ])
            )
        ]

    mask = _base64_img(d.get('maskImageBase64'), max_w=8.2 * cm, max_h=5.6 * cm) if not is_intact else None
    depth_map_img = _base64_img(vol.get('depth_map_base64'), max_w=8.2 * cm, max_h=5.6 * cm) if not is_intact else None
    if mask and depth_map_img:
        story += [
            Paragraph('Segmentation Mask &amp; Topographic Depth Map', styles['H6']),
            Table(
                [
                    [Paragraph('Tissue Segmentation Mask', cell_bold_style), Paragraph('Topographic Depth Elevation Map', cell_bold_style)],
                    [mask, depth_map_img],
                ],
                colWidths=[8.6 * cm, 8.6 * cm],
                style=TableStyle([
                    ('GRID', (0, 0), (-1, -1), 0.35, colors.HexColor('#DCEAF0')),
                    ('BACKGROUND', (0, 0), (-1, 0), colors.HexColor('#EEF7FA')),
                    ('ALIGN', (0, 0), (-1, -1), 'CENTER'),
                    ('VALIGN', (0, 1), (-1, 1), 'MIDDLE'),
                ])
            ),
        ]
    elif mask:
        story += [Paragraph('Deep Learning Segmentation Mask', styles['H6']), mask]
    elif depth_map_img:
        story += [Paragraph('3D Topographic Depth Elevation Map', styles['H6']), depth_map_img]

    story += [PageBreak(), Paragraph('SINBAD Clinical Scoring Matrix', styles['H6'])]
    sinbad_rows = [
        [Paragraph(_esc(k), cell_bold_style), Paragraph(_esc(v), cell_style)]
        for k, v in [
            ['Site (Forefoot vs Hindfoot)', str(b.get('siteScore', '—'))],
            ['Ischemia (Pedal Pulses / ABI)', str(b.get('ischemiaScore', '—'))],
            ['Neuropathy (10g Monofilament)', str(b.get('neuropathyScore', '—'))],
            ['Bacterial Infection (Clinical Confirmation)', str(b.get('infectionScore', '—'))],
            ['Area (>= 1 cm², Calibrated)', str(b.get('areaScore', '—'))],
            ['Depth (Subcutaneous / Deep / Bone)', str(b.get('depthScore', '—'))]
        ]
    ]
    sb = Table(sinbad_rows, colWidths=[10 * cm, 7.2 * cm])
    sb.setStyle(TableStyle([
        ('GRID', (0, 0), (-1, -1), 0.35, colors.HexColor('#DCEAF0')),
        ('BACKGROUND', (0, 0), (0, -1), colors.HexColor('#EEF7FA')),
        ('FONTNAME', (0, 0), (0, -1), font_bold),
        ('FONTSIZE', (0, 0), (-1, -1), 9)
    ]))
    story += [sb]

    story += [Paragraph('Clinical Findings', styles['H6'])]
    for x in report.get('findings') or []:
        story.append(Paragraph('• ' + _esc(x), styles['BodyText']))

    protocol = report.get('clinicalProtocol') or {}
    if doc_rev:
        verified_at = doc_rev.get('created_at') or (report.get('doctorReview') or {}).get('verifiedAt') or '—'
        story += [
            Paragraph('Attending Physician Clinical Directives & Prescriptions', styles['H6']),
            Paragraph(
                f"<b>Attending Physician:</b> {_esc(doc_rev.get('physician_name', 'Attending Physician'))} &nbsp;&nbsp;|&nbsp;&nbsp; <b>Status:</b> {_esc(doc_rev.get('review_status', 'Verified'))} &nbsp;&nbsp;|&nbsp;&nbsp; <b>Verified At:</b> {_esc(verified_at)}",
                styles['BodyText']
            ),
            Paragraph(f"<b>Clinical Directives:</b> {_esc(doc_rev.get('doctor_notes', '—'))}", styles['BodyText'])
        ]
        if doc_rev.get('prescriptions'):
            story += [Paragraph(f"<b>Prescribed Regimen:</b> {_esc(', '.join(map(str, doc_rev['prescriptions'])))}", styles['BodyText'])]
        if doc_rev.get('precautions'):
            story += [Paragraph(f"<b>Care Precautions:</b> {_esc(', '.join(map(str, doc_rev['precautions'])))}", styles['BodyText'])]
        if doc_rev.get('follow_up_date'):
            story += [Paragraph(f"<b>Scheduled Follow-up:</b> {_esc(doc_rev['follow_up_date'])}", styles['BodyText'])]
        if protocol.get('recommendation') or protocol.get('actionDeadline'):
            story += [
                Paragraph(f"<b>Care Protocol Summary:</b> {_esc(protocol.get('recommendation', '—'))}", styles['BodyText']),
                Paragraph(f"<b>Clinical Action Window:</b> {_esc(protocol.get('actionDeadline', '—'))}", styles['BodyText']),
            ]
        story += [Spacer(1, 6)]
    else:
        story += [
            Paragraph('Physician Clinical Verification Status', styles['H6']),
            Paragraph('<b>Status:</b> Awaiting Attending Specialist Sign-off (In Clinical Triage Queue)', styles['BodyText']),
            Paragraph(
                '<i>Official physician prescriptions and customized care directives will be appended once clinical verification is finalized by the attending healthcare team.</i>',
                styles['Small']
            ),
            Spacer(1, 4),
            Paragraph('Preliminary AI Care Protocol & Escalation Advisory', styles['H6']),
            Paragraph(f"<b>Care Recommendation:</b> {_esc(protocol.get('recommendation', '—'))}", styles['BodyText']),
            Paragraph(f"<b>Clinical Deadline:</b> {_esc(protocol.get('actionDeadline', '—'))}", styles['BodyText']),
            Paragraph(f"<b>AI Assistive Telemetry Advisory:</b> {_esc(protocol.get('doctorFeedback', ''))}", styles['BodyText'])
        ]

    if referrals_list:
        story += [Paragraph('Ordered Specialist / Vascular Referrals', styles['H6'])]
        for ref in referrals_list:
            story.append(
                Paragraph(
                    f"• <b>{_esc(ref.get('department_label') or ref.get('departmentLabel') or 'Specialist Consult')}</b> "
                    f"[{_esc(str(ref.get('priority', 'routine')).upper())}] — {_esc(ref.get('clinical_notes') or ref.get('clinicalNotes') or '')} "
                    f"(Ref: {_esc(ref.get('referral_code') or ref.get('referralCode') or '—')})",
                    styles['BodyText'],
                )
            )

    red_flag_box = Table(
        [[Paragraph(
            "<b>EMERGENCY RED-FLAG INSTRUCTIONS:</b> Seek immediate emergency medical attention (ER or urgent vascular clinic) "
            "if you develop fever, chills, rapidly spreading redness or warmth up the foot/ankle, foul-smelling or purulent drainage, "
            "sudden severe pain, or new dark/black tissue discoloration.",
            ParagraphStyle(name='RedFlag', parent=cell_style, textColor=colors.HexColor('#991B1B'))
        )]],
        colWidths=[17.2 * cm]
    )
    red_flag_box.setStyle(TableStyle([
        ('BACKGROUND', (0, 0), (-1, -1), colors.HexColor('#FEF2F2')),
        ('BOX', (0, 0), (-1, -1), 0.9, colors.HexColor('#EF4444')),
        ('LEFTPADDING', (0, 0), (-1, -1), 8),
        ('RIGHTPADDING', (0, 0), (-1, -1), 8),
        ('TOPPADDING', (0, 0), (-1, -1), 6),
        ('BOTTOMPADDING', (0, 0), (-1, -1), 6),
    ]))

    story += [
        Spacer(1, 8),
        red_flag_box,
        Spacer(1, 8),
        Paragraph(
            'This automated clinical report was generated by the Heal6 Edge-to-Cloud Diagnostic Engine. It serves as an assistive triage aid and should be correlated with comprehensive physical and clinical evaluation by an accredited medical practitioner.',
            styles['Small']
        )
    ]
    doc.build(story)