"""Monthly salaries (owner only), so the reports can show profit:
money received in a month minus that month's salaries.

Kept in the app_settings table, one row per month (key "salary:YYYY-MM",
value {"<employee id>": amount}), so no database upgrade is needed.
"""

import json
import re
from typing import Dict, List

from fastapi import APIRouter, Depends, HTTPException, Query
from pydantic import BaseModel, Field
from sqlalchemy.orm import Session

import activity
import models
from auth import OWNER
from database import get_db

router = APIRouter(prefix="/api/v1")

MONTH = re.compile(r"^\d{4}-(0[1-9]|1[0-2])$")
PREFIX = "salary:"


class SalaryEntry(BaseModel):
    employee_id: int
    amount: int = Field(ge=0, le=10_000_000)


class SalaryMonth(BaseModel):
    month: str
    entries: List[SalaryEntry]
    total: int


class SalaryMonthIn(BaseModel):
    entries: List[SalaryEntry]


class SalaryYear(BaseModel):
    year: int
    months: Dict[str, int]  # "2026-11": total


def _check_month(month: str):
    if not MONTH.match(month):
        raise HTTPException(status_code=422, detail="Month must look like 2026-11.")


def _read(db: Session, month: str) -> Dict[int, int]:
    row = db.get(models.AppSetting, PREFIX + month)
    if not row or not row.value:
        return {}
    try:
        return {int(key): int(value) for key, value in json.loads(row.value).items()}
    except (ValueError, TypeError, AttributeError):
        return {}


def _response(month: str, amounts: Dict[int, int]) -> dict:
    entries = [{"employee_id": key, "amount": value} for key, value in sorted(amounts.items())]
    return {"month": month, "entries": entries, "total": sum(amounts.values())}


@router.get("/salaries", response_model=SalaryYear)
def salaries_for_year(year: int = Query(ge=2000, le=2100), db: Session = Depends(get_db), user=Depends(OWNER)):
    rows = (
        db.query(models.AppSetting)
        .filter(models.AppSetting.key.like(f"{PREFIX}{year}-%"))
        .all()
    )
    months = {}
    for row in rows:
        month = row.key[len(PREFIX):]
        if MONTH.match(month):
            months[month] = sum(_read(db, month).values())
    return {"year": year, "months": months}


@router.get("/salaries/{month}", response_model=SalaryMonth)
def salaries_for_month(month: str, db: Session = Depends(get_db), user=Depends(OWNER)):
    _check_month(month)
    return _response(month, _read(db, month))


@router.put("/salaries/{month}", response_model=SalaryMonth)
def save_salaries(month: str, data: SalaryMonthIn, db: Session = Depends(get_db), user=Depends(OWNER)):
    _check_month(month)
    known = {e.id: e.name for e in db.query(models.Employee).all()}
    amounts = {}
    for entry in data.entries:
        if entry.employee_id not in known:
            raise HTTPException(status_code=422, detail=f"Unknown employee {entry.employee_id}.")
        if entry.amount > 0:
            amounts[entry.employee_id] = entry.amount

    before = _read(db, month)
    key = PREFIX + month
    row = db.get(models.AppSetting, key)
    value = json.dumps({str(k): v for k, v in sorted(amounts.items())}) if amounts else None
    if row:
        row.value = value
    else:
        db.add(models.AppSetting(key=key, value=value))

    changed = activity.changes(
        {known[k]: v for k, v in before.items() if k in known},
        {known[k]: amounts.get(k) for k in set(before) | set(amounts) if k in known},
    )
    if changed:
        activity.log(db, user, "settings", None, "salaries", label=month, changes=changed, total=sum(amounts.values()))
    db.commit()
    return _response(month, amounts)
