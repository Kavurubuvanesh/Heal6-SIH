from datetime import datetime, timezone
from typing import Optional, Union, List, Any
from pydantic import BaseModel, ConfigDict, field_validator
from fastapi import APIRouter, Depends, HTTPException
from fastapi.concurrency import run_in_threadpool
from sqlalchemy import select
from app.db.patient_db import execute, profile_dict, get_owned_patient_identifiers
from app.core.patient_auth import get_current_patient_id
from app.core.database import AsyncSessionLocal
from app.db.models.patient import Patient
from app.services.notification_service import register_push_token_sync, unregister_push_token_sync

router = APIRouter()


class PushTokenPayload(BaseModel):
    expoPushToken: str
    platform: str = "unknown"


class Profile(BaseModel):
    model_config = ConfigDict(extra="ignore")

    name: str = ''
    age: Union[str, int, float, None] = ''
    gender: str = ''
    dateOfBirth: str = ''
    heightCm: Union[str, int, float, None] = ''
    weightKg: Union[str, int, float, None] = ''
    bloodGroup: str = ''
    diabetesType: str = 'type2'
    diabetesDurationYears: Union[str, int, float, None] = ''
    previousUlcer: bool = False
    symptoms: Union[str, List[str], None] = ''
    allergies: str = ''
    phone: str = ''
    emergencyContact: str = ''

    @field_validator('age', 'heightCm', 'weightKg', 'diabetesDurationYears', mode='before')
    @classmethod
    def _coerce_to_str(cls, v: Any) -> str:
        if v is None:
            return ''
        return str(v).strip()

    @field_validator('symptoms', mode='before')
    @classmethod
    def _coerce_symptoms(cls, v: Any) -> str:
        if v is None:
            return ''
        if isinstance(v, list):
            return ','.join(str(item).strip() for item in v if str(item).strip())
        return str(v).strip()


@router.get('/me', summary="Get Current Patient Profile")
async def get_profile(user_id: int = Depends(get_current_patient_id)):
    prof = await run_in_threadpool(profile_dict, user_id)
    return prof or {}


@router.put('/me', summary="Update Current Patient Profile")
async def save_profile(body: Profile, user_id: int = Depends(get_current_patient_id)):
    now = datetime.now(timezone.utc).isoformat()
    await run_in_threadpool(
        execute,
        '''
        INSERT INTO profiles(user_id, name, age, gender, date_of_birth, height_cm, weight_kg, blood_group,
                             diabetes_type, diabetes_duration_years, previous_ulcer, symptoms, allergies,
                             phone, emergency_contact, updated_at)
        VALUES(?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
        ON CONFLICT(user_id) DO UPDATE SET
            name = excluded.name,
            age = excluded.age,
            gender = excluded.gender,
            date_of_birth = excluded.date_of_birth,
            height_cm = excluded.height_cm,
            weight_kg = excluded.weight_kg,
            blood_group = excluded.blood_group,
            diabetes_type = excluded.diabetes_type,
            diabetes_duration_years = excluded.diabetes_duration_years,
            previous_ulcer = excluded.previous_ulcer,
            symptoms = excluded.symptoms,
            allergies = excluded.allergies,
            phone = excluded.phone,
            emergency_contact = excluded.emergency_contact,
            updated_at = excluded.updated_at
        ''',
        (
            user_id, body.name, str(body.age), body.gender, body.dateOfBirth,
            str(body.heightCm), str(body.weightKg), body.bloodGroup,
            body.diabetesType, str(body.diabetesDurationYears), int(body.previousUlcer),
            str(body.symptoms), body.allergies, body.phone, body.emergencyContact, now
        )
    )
    if body.name and body.name.strip():
        await run_in_threadpool(
            execute,
            'UPDATE users SET name = ? WHERE id = ?',
            (body.name.strip(), user_id)
        )

    # Best-effort sync of updated demographics into Doctor Portal clinical charts
    try:
        owned_pids = await run_in_threadpool(get_owned_patient_identifiers, user_id)
        if owned_pids:
            parsed_age = None
            try:
                if str(body.age or '').strip().isdigit():
                    parsed_age = max(1, min(120, int(str(body.age).strip())))
            except Exception:
                parsed_age = None
            async with AsyncSessionLocal() as session:
                res = await session.execute(select(Patient).where(Patient.id.in_(owned_pids)))
                pats = res.scalars().all()
                for p in pats:
                    if body.name and body.name.strip():
                        p.name = body.name.strip()
                    if parsed_age is not None:
                        p.age = parsed_age
                    if body.gender and body.gender.strip():
                        p.gender = body.gender.strip()
                    if body.diabetesType and body.diabetesType.strip():
                        p.diabetes_type = body.diabetesType.strip()
                if pats:
                    await session.commit()
    except Exception:
        pass

    return await run_in_threadpool(profile_dict, user_id)


@router.post('/push-token', summary="Register Mobile Device Expo Push Token")
async def register_push_token(
    body: PushTokenPayload,
    user_id: int = Depends(get_current_patient_id),
):
    ok = await run_in_threadpool(register_push_token_sync, user_id, body.expoPushToken, body.platform)
    if not ok:
        raise HTTPException(status_code=400, detail="Invalid Expo push token format.")
    return {"success": True, "registered": True}


@router.delete('/push-token', summary="Unregister Mobile Device Expo Push Token")
async def unregister_push_token(
    token: Optional[str] = None,
    user_id: int = Depends(get_current_patient_id),
):
    removed = await run_in_threadpool(unregister_push_token_sync, user_id, token)
    return {"success": True, "removed": removed}