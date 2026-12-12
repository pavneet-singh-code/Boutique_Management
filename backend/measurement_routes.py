"""Dress parts and measurements.

- Every order has parts (suit, salwar, lehenga…), each with its own measurements.
- When a part is saved with measurements, the customer remembers them for
  that kind of part; her next order's card of the same kind starts from them.
- Owner, uploader and boutique manager can change them; everyone who works on
  the order can see them.
"""

import json
from datetime import date, datetime, timedelta, timezone
from typing import List

from fastapi import APIRouter, Depends, HTTPException
from sqlalchemy.orm import Session

import activity
import models
import parts
import schemas
from auth import ANYONE, EDITORS, OWNER
from database import get_db

router = APIRouter(prefix="/api/v1")

IST = timezone(timedelta(hours=5, minutes=30))


def today_ist() -> date:
    return datetime.now(IST).date()


def _dump(value):
    return json.dumps(value, ensure_ascii=False) if value else None


def read_input(data):
    """Cleaned (values, units, extras) from a card. Each measurement has its own
    unit; `data.unit` is used for any sent without one (older app versions)."""
    values = parts.clean_values(data.values)
    units = {key: parts.unit_of(data.units.get(key) or data.unit) for key in values}
    extras = parts.clean_extras([{**e.model_dump(), "unit": e.unit or data.unit} for e in data.extras])
    return values, units, extras


def _same(stored, values, units, extras):
    """Is this stored set (order part or customer set) the same as these measurements?"""
    return stored.values == values and stored.units == units and stored.extras == extras


def latest_measurement(db: Session, customer_id, part):
    return (
        db.query(models.CustomerMeasurement)
        .filter(models.CustomerMeasurement.customer_id == customer_id, models.CustomerMeasurement.part == part)
        .order_by(models.CustomerMeasurement.taken_on.desc(), models.CustomerMeasurement.id.desc())
        .first()
    )


def remember(db: Session, user, customer_id, part, values, units, extras, note, order=None):
    """Saves these measurements as the customer's newest set for this part,
    unless they are the same as her newest set already. Returns that set."""
    latest = latest_measurement(db, customer_id, part)
    if latest and _same(latest, values, units, extras):
        return latest
    measurement = models.CustomerMeasurement(
        customer_id=customer_id,
        part=part,
        unit="in",
        values_json=_dump(parts.pack(values, units)),
        extras_json=_dump(extras),
        note=note,
        taken_on=today_ist(),
        taken_by=user.id if user else None,
        order_id=order.id if order else None,
        order_number=order.order_number if order else None,
    )
    db.add(measurement)
    db.flush()
    return measurement


def save_items(db: Session, user, order: models.Order, items: List[schemas.OrderItemIn]):
    """Makes the order's parts exactly `items` (kept parts by id, new ones added,
    missing ones removed) and remembers new measurements for the customer."""
    # Parts the owner removed later still work on orders that already have them.
    known = parts.part_keys(db) | {item.part for item in order.items}
    for item in items:
        if item.part not in known:
            raise HTTPException(status_code=422, detail=f"Unknown dress part: {item.part}")

    existing = {item.id: item for item in order.items}
    wanted_ids = {item.id for item in items if item.id}
    if wanted_ids - set(existing):
        raise HTTPException(status_code=422, detail="One of the parts doesn't belong to this order.")

    before = [(i.part, i.values, i.units, i.extras, i.note) for i in order.items]

    for item_id, item in existing.items():
        if item_id not in wanted_ids:
            # Steps for this part become steps for the whole order.
            for task in order.tasks:
                if task.order_item_id == item_id:
                    task.order_item_id = None
            order.items.remove(item)
            db.delete(item)

    for position, data in enumerate(items, start=1):
        values, units, extras = read_input(data)
        note = (data.note or "").strip() or None
        row = existing.get(data.id) if data.id else None
        # Unchanged measurements (e.g. editing an old order's dates) are not
        # remembered again, so they don't replace the customer's newer ones.
        changed = row is None or row.part != data.part or not _same(row, values, units, extras)
        if row is None:
            row = models.OrderItem(part=data.part)
            order.items.append(row)
        row.part = data.part
        row.unit = "in"
        row.position = position
        row.values_json = _dump(parts.pack(values, units))
        row.extras_json = _dump(extras)
        row.note = note
        if not changed:
            continue
        row.updated_by = user.id if user else None

        source = None
        if order.customer_id and (values or extras):
            source = remember(db, user, order.customer_id, data.part, values, units, extras, note, order)
        elif data.from_measurement_id and order.customer_id:
            source = db.get(models.CustomerMeasurement, data.from_measurement_id)
            if source and (source.customer_id != order.customer_id or source.part != data.part):
                source = None
        row.from_measurement_id = source.id if source else None

    db.flush()
    after = [(i.part, i.values, i.units, i.extras, i.note) for i in order.items]
    if before != after:
        activity.log(
            db, user, "order", order.id, "parts_updated",
            label=activity.order_label(order),
            parts=[i.part for i in order.items],
        )


# ---------------------------------------------------------------- The list of parts

@router.get("/parts", response_model=schemas.PartsCatalog)
def list_parts(db: Session = Depends(get_db), user=Depends(ANYONE)):
    return parts.catalog(db)


@router.put("/parts", response_model=schemas.PartsCatalog)
def save_parts(data: schemas.PartsCustom, db: Session = Depends(get_db), user=Depends(OWNER)):
    """Owner: their own parts, and extra measurements for any part."""
    builtin = {key for key, *_ in parts.BUILT_IN}
    custom_keys = [part.key for part in data.custom]
    if len(set(custom_keys)) != len(custom_keys) or set(custom_keys) & builtin:
        raise HTTPException(status_code=422, detail="Every part needs its own name.")
    all_keys = builtin | set(custom_keys)
    for key, fields in data.extra.items():
        if key not in all_keys:
            raise HTTPException(status_code=422, detail=f"Unknown dress part: {key}")
    for part in data.custom:
        field_keys = [f.key for f in part.fields] + [f.key for f in data.extra.get(part.key, [])]
        if len(set(field_keys)) != len(field_keys):
            raise HTTPException(status_code=422, detail=f"A measurement is listed twice on {part.en}.")
    for key, _en, _hi, fields in parts.BUILT_IN:
        built = set(fields)
        extra_keys = [f.key for f in data.extra.get(key, [])]
        if len(set(extra_keys)) != len(extra_keys) or built & set(extra_keys):
            raise HTTPException(status_code=422, detail="A measurement is listed twice.")

    value = {
        "custom": [part.model_dump() for part in data.custom],
        "extra": {key: [f.model_dump() for f in fields] for key, fields in data.extra.items() if fields},
    }
    row = db.get(models.AppSetting, parts.SETTINGS_KEY)
    before = row.value if row else None
    text = json.dumps(value, ensure_ascii=False)
    if row:
        row.value = text
    else:
        db.add(models.AppSetting(key=parts.SETTINGS_KEY, value=text))
    if before != text:
        activity.log(db, user, "settings", None, "parts", parts=[p.en for p in data.custom])
    db.commit()
    return parts.catalog(db)


# ---------------------------------------------------------------- A customer's measurements

def _customer_or_404(db, customer_id):
    customer = db.get(models.Customer, customer_id)
    if not customer:
        raise HTTPException(status_code=404, detail="Customer not found")
    return customer


@router.get("/customers/{customer_id}/measurements", response_model=List[schemas.MeasurementOut])
def customer_measurements(customer_id: int, db: Session = Depends(get_db), user=Depends(EDITORS)):
    """Every measurement set of this customer, newest first."""
    return _customer_or_404(db, customer_id).measurements


@router.post("/customers/{customer_id}/measurements", response_model=schemas.MeasurementOut)
def take_measurements(
    customer_id: int, data: schemas.MeasurementIn, db: Session = Depends(get_db), user=Depends(EDITORS)
):
    """New measurements without an order (e.g. measured in the shop)."""
    customer = _customer_or_404(db, customer_id)
    if data.part not in parts.part_keys(db):
        raise HTTPException(status_code=422, detail=f"Unknown dress part: {data.part}")
    values, units, extras = read_input(data)
    if not values and not extras:
        raise HTTPException(status_code=422, detail="Enter at least one measurement.")
    measurement = models.CustomerMeasurement(
        customer_id=customer.id,
        part=data.part,
        unit="in",
        values_json=_dump(parts.pack(values, units)),
        extras_json=_dump(extras),
        note=(data.note or "").strip() or None,
        taken_on=data.taken_on or today_ist(),
        taken_by=user.id,
    )
    db.add(measurement)
    db.flush()
    activity.log(db, user, "customer", customer.id, "measured", label=customer.name, part=data.part)
    db.commit()
    db.refresh(measurement)
    return measurement


@router.delete("/measurements/{measurement_id}")
def delete_measurements(measurement_id: int, db: Session = Depends(get_db), user=Depends(EDITORS)):
    """Removes a wrong measurement set (orders keep their own copies)."""
    measurement = db.get(models.CustomerMeasurement, measurement_id)
    if not measurement:
        raise HTTPException(status_code=404, detail="Measurements not found")
    for item in db.query(models.OrderItem).filter(models.OrderItem.from_measurement_id == measurement.id):
        item.from_measurement_id = None
    activity.log(
        db, user, "customer", measurement.customer_id, "measurements_deleted",
        label=measurement.customer.name, part=measurement.part, taken_on=measurement.taken_on,
    )
    db.delete(measurement)
    db.commit()
    return {"message": "Measurements deleted"}
