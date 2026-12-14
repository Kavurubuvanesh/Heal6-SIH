import base64
import json
import os
from io import BytesIO
from typing import Tuple
from xml.sax.saxutils import escape as _xml_escape
from reportlab.lib import colors
from reportlab.pdfbase import pdfmetrics
from reportlab.pdfbase.ttfonts import TTFont


def _esc(val) -> str:
    return _xml_escape(str(val if val is not None else '—'))


_FONT_CACHE: Tuple[str, str] | None = None


def _resolve_unicode_fonts() -> Tuple[str, str]:
    """Registers a Unicode/Indic TrueType font pair so Hindi/Odia/INR symbols render cleanly in PDFs."""
    global _FONT_CACHE
    if _FONT_CACHE is not None:
        return _FONT_CACHE

    candidates = [
        # Linux (Debian / Ubuntu containers with fonts-noto-core / fonts-dejavu-core)
        (
            "Heal6NotoSans",
            "/usr/share/fonts/truetype/noto/NotoSansDevanagari-Regular.ttf",
            None,
            "/usr/share/fonts/truetype/noto/NotoSansDevanagari-Bold.ttf",
            None,
        ),
        (
            "Heal6DejaVu",
            "/usr/share/fonts/truetype/dejavu/DejaVuSans.ttf",
            None,
            "/usr/share/fonts/truetype/dejavu/DejaVuSans-Bold.ttf",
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
    styles['BodyText'].wordWrap = 'CJK'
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

    story = [
        Paragraph('Heal6 Clinical Screening &amp; Decision-Support Report', styles['HealTitle']),
        Paragraph('Diabetic Foot Risk Screening &amp; SINBAD Protocol Summary — Screening Aid Only (Not a Standalone Medical Diagnosis)', styles['Small']),
        Spacer(1, 6)
    ]
    story += [
        Paragraph(f"<b>Report Identifier:</b> {_esc(rep_num)} &nbsp;&nbsp;|&nbsp;&nbsp; <b>Patient ID:</b> {_esc(pat_id)}", styles['BodyText']),
        Paragraph(f"<b>Assessment ID:</b> {_esc(asmt_id)}", styles['BodyText']),
        Paragraph(f"<b>Generated At:</b> {_esc(report.get('generatedAt', '—'))}", styles['BodyText']),
        Spacer(1, 7)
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
        ['Diabetes Type', _fmt_opt(profile.get('diabetesType')), 'Duration', _fmt_opt(profile.get('diabetesDurationYears'), ' years')],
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
    is_intact = (d.get('woundDetected') is False) if ('woundDetected' in d) else (area_val <= 0.0)
    max_depth = 0.0 if is_intact else float(vol.get('max_depth_mm', 0.0) or 0.0)
    mean_depth = 0.0 if is_intact else float(vol.get('mean_depth_mm', 0.0) or 0.0)
    volume_cm3 = 0.0 if is_intact else float(vol.get('wound_volume_cm3', 0.0) or 0.0)
    depth_class = 'Intact Epithelium (0.0 mm)' if is_intact else str(vol.get('depth_classification', 'Superficial Dermal Ulcer'))

    raw_summary = [
        ['Triage Severity', report.get('riskLevel') or report.get('severityTier', '—')],
        ['SINBAD Score', f"{b.get('totalScore', '—')} / {b.get('maxPossibleScore', 6)}"],
        ['Visual Ulcer Classification', str(d.get('task1Classification', '—'))],
        ['Model Confidence', f"{d.get('convnextConfidence', '—')}%"],
        ['Visual Ulcer / Infection Signal', f"{d.get('infectionRiskPercent', '—')}% (Confirm clinically)"],
        ['Wound Surface Area', f"{area_val:.2f} cm² ({'ArUco Calibrated' if d.get('arucoDetected') else 'Uncalibrated Estimate'})"],
        ['Estimated Depth (2D Visual Heuristic)', f"~{max_depth:.2f} mm ({depth_class}) — Not hardware LiDAR"],
        ['Estimated Volume (2D Visual Heuristic)', f"Mean: ~{mean_depth:.2f} mm  |  Est. Volume: ~{volume_cm3:.3f} cm³"],
        ['Spatial Calibration Status', 'Calibrated (25mm ArUco Marker)' if d.get('arucoDetected') else 'Uncalibrated — No 25mm Marker Detected'],
        ['Optical Scale Ratio', f"{d.get('pixelsPerCm', 42.0)} px/cm"]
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

    story += [Paragraph('Captured Wound Photograph', styles['H6'])]
    im = _img(image_path, max_w=16 * cm, max_h=8.5 * cm)
    if im:
        story += [im, Spacer(1, 5)]
    else:
        story += [Paragraph('Captured image could not be embedded.', styles['Small'])]

    cropped_b64 = d.get('croppedImageBase64')
    if cropped_b64 and not is_intact:
        c_im = _base64_img(cropped_b64, max_w=16 * cm, max_h=8.0 * cm)
        if c_im:
            story += [Paragraph('Focused Wound Region of Interest (High-Precision ROI)', styles['H6']), c_im, Spacer(1, 5)]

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

    mask = _base64_img(d.get('maskImageBase64'), max_w=16 * cm, max_h=7.0 * cm)
    if mask and not is_intact:
        story += [Paragraph('Deep Learning Segmentation Mask', styles['H6']), mask]

    depth_map_img = _base64_img(vol.get('depth_map_base64'), max_w=16 * cm, max_h=7.0 * cm)
    if depth_map_img and not is_intact:
        story += [Paragraph('3D Topographic Depth Elevation Map', styles['H6']), depth_map_img]

    story += [PageBreak(), Paragraph('SINBAD Clinical Scoring Matrix', styles['H6'])]
    sinbad_rows = [
        [Paragraph(_esc(k), cell_bold_style), Paragraph(_esc(v), cell_style)]
        for k, v in [
            ['Site (Forefoot vs Hindfoot)', str(b.get('siteScore', '—'))],
            ['Ischemia (Pedal Pulses / ABI)', str(b.get('ischemiaScore', '—'))],
            ['Neuropathy (10g Monofilament)', str(b.get('neuropathyScore', '—'))],
            ['Bacterial Infection (Clinical / AI)', str(b.get('infectionScore', '—'))],
            ['Area (>= 1 cm²)', str(b.get('areaScore', '—'))],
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
    doc_rev = None
    try:
        from app.db.patient_db import fetchone
        row = None
        gen_at = str(report.get('generatedAt') or '')
        if rep_num != '—':
            row = fetchone(
                "SELECT * FROM doctor_reviews WHERE report_number = ? AND review_status != 'SUPERSEDED' ORDER BY id DESC LIMIT 1",
                (rep_num,)
            )
        if not row and pat_id != '—' and gen_at:
            row = fetchone(
                "SELECT * FROM doctor_reviews WHERE patient_identifier = ? AND (report_number IS NULL OR report_number = '') AND review_status != 'SUPERSEDED' AND created_at >= ? ORDER BY id DESC LIMIT 1",
                (pat_id, gen_at)
            )
        if row:
            doc_rev = dict(row)
            if doc_rev.get('prescriptions_json'):
                doc_rev['prescriptions'] = json.loads(doc_rev['prescriptions_json'])
            if doc_rev.get('precautions_json'):
                doc_rev['precautions'] = json.loads(doc_rev['precautions_json'])
    except Exception:
        doc_rev = None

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

    loc = report.get('location') or {}
    story += [
        Paragraph('Geographic Telemetry & Context', styles['H6']),
        Paragraph(f"Latitude: {_esc(loc.get('latitude', '—'))}   Longitude: {_esc(loc.get('longitude', '—'))}", styles['Small']),
        Spacer(1, 10),
        Paragraph(
            'This automated clinical report was generated by the Heal6 Edge-to-Cloud Diagnostic Engine. It serves as an assistive triage aid and should be correlated with comprehensive physical and clinical evaluation by an accredited medical practitioner.',
            styles['Small']
        )
    ]
    doc.build(story)