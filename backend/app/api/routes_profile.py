from datetime import datetime, timezone
from typing import Optional, Union, List, Any
from pydantic import BaseModel, ConfigDict, field_validator
from fastapi import APIRouter, Depends
from fastapi.concurrency import run_in_threadpool
from app.db.patient_db import execute, profile_dict
from app.core.patient_auth import get_current_patient_id

router = APIRouter()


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
    return await run_in_threadpool(profile_dict, user_id)