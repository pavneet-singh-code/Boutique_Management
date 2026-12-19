"""Customers, bills and boutique settings."""

from datetime import date
from typing import List, Optional

from fastapi import APIRouter, Depends, HTTPException
from sqlalchemy.orm import Session, selectinload

import activity
import advances
import models
import schemas
import services
from auth import EDITORS, OWNER, STAFF
from database import get_db

router = APIRouter(prefix="/api/v1")

CUSTOMER_FIELDS = ("name", "phone", "notes")


def get_customer_or_404(db: Session, customer_id: int) -> models.Customer:
    customer = db.get(models.Customer, customer_id)
    if not customer:
        raise HTTPException(status_code=404, detail="Customer not found")
    return customer


def check_phone_free(db: Session, phone, exclude_id=None):
    if phone and services.find_customer_by_phone(db, phone, exclude_id=exclude_id):
        services.conflict("phone_in_use", f"Phone number {phone} already belongs to another customer.")


# ---------------------------------------------------------------- Customers

@router.get("/customers", response_model=List[schemas.CustomerSummary])
def list_customers(db: Session = Depends(get_db), user=Depends(EDITORS)):
    """Also for the boutique manager (choosing the customer on an order), without money."""
    customers = (
        db.query(models.Customer)
        .options(selectinload(models.Customer.orders).selectinload(models.Order.bill))
        .all()
    )
    summaries = [services.customer_summary(c) for c in customers]
    if user.role == "manager":
        for summary in summaries:
            summary.update(total_value=0, received=0, balance_due=0)
    return summaries


@router.get("/customers/{customer_id}", response_model=schemas.CustomerDetail)
def get_customer(customer_id: int, db: Session = Depends(get_db), user=Depends(STAFF)):
    customer = get_customer_or_404(db, customer_id)
    return {
        **services.customer_summary(customer),
        "orders": sorted(customer.orders, key=lambda o: (o.order_date or date.min, o.id)),
        "bills": [services.bill_response(b) for b in sorted(customer.bills, key=lambda b: b.id)],
        "advances": [a.summary() for a in customer.advances],
        "extra_paid": advances.customer_extra(customer),
    }


@router.post("/customers", response_model=schemas.CustomerSummary)
def create_customer(data: schemas.CustomerCreate, db: Session = Depends(get_db), user=Depends(EDITORS)):
    check_phone_free(db, data.phone)
    customer = models.Customer(name=data.name, phone=data.phone, notes=data.notes)
    db.add(customer)
    db.flush()
    activity.log(db, user, "customer", customer.id, "created", label=customer.name)
    db.commit()
    db.refresh(customer)
    return services.customer_summary(customer)


@router.patch("/customers/{customer_id}", response_model=schemas.CustomerSummary)
def update_customer(
    customer_id: int, data: schemas.CustomerUpdate, db: Session = Depends(get_db), user=Depends(STAFF)
):
    customer = get_customer_or_404(db, customer_id)
    changes = data.model_dump(exclude_unset=True)
    if "name" in changes and not changes["name"]:
        raise HTTPException(status_code=422, detail="Customer name cannot be empty.")
    if "phone" in changes:
        check_phone_free(db, changes["phone"], exclude_id=customer.id)
    before = activity.snapshot(customer, CUSTOMER_FIELDS)
    for key, value in changes.items():
        setattr(customer, key, value)
    activity.log(db, user, "customer", customer.id, "updated", label=customer.name,
                 changes=activity.changes(before, activity.snapshot(customer, CUSTOMER_FIELDS)))
    db.commit()
    db.refresh(customer)
    return services.customer_summary(customer)


@router.post("/customers/{customer_id}/merge", response_model=schemas.CustomerSummary)
def merge_customers(
    customer_id: int, data: schemas.MergeRequest, db: Session = Depends(get_db), user=Depends(OWNER)
):
    """Moves everything from `other_id` into this customer and removes the other."""
    keep = get_customer_or_404(db, customer_id)
    other = get_customer_or_404(db, data.other_id)
    if keep.id == other.id:
        raise HTTPException(status_code=422, detail="Choose two different customers.")

    # Move through the relationships (not just the ids), so deleting `other`
    # below can't unlink these orders and bills.
    for order in list(other.orders):
        order.customer = keep
    for bill in list(other.bills):
        bill.customer = keep
    for advance in list(other.advances):
        advance.customer = keep
    for measurement in list(other.measurements):
        measurement.customer = keep
    if not keep.phone and other.phone:
        phone, other.phone = other.phone, None
        db.flush()
        keep.phone = phone
    if other.notes:
        keep.notes = f"{keep.notes}\n{other.notes}" if keep.notes else other.notes

    activity.log(db, user, "customer", keep.id, "merged", label=keep.name,
                 merged_name=other.name, merged_id=other.id,
                 orders=len(other.orders), bills=len(other.bills))
    db.flush()
    db.delete(other)
    db.commit()
    db.refresh(keep)
    return services.customer_summary(keep)


@router.delete("/customers/{customer_id}")
def delete_customer(customer_id: int, db: Session = Depends(get_db), user=Depends(OWNER)):
    customer = get_customer_or_404(db, customer_id)
    if customer.orders:
        services.conflict("customer_has_orders", "This customer still has orders.")
    activity.log(db, user, "customer", customer.id, "deleted", label=customer.name)
    db.delete(customer)
    db.commit()
    return {"message": "Customer deleted"}


# ---------------------------------------------------------------- Advances

def get_advance_or_404(db: Session, advance_id: int) -> models.Advance:
    advance = db.get(models.Advance, advance_id)
    if not advance:
        raise HTTPException(status_code=404, detail="Advance not found")
    return advance


def log_advance(db, user, advance, action, **details):
    orders = [link.order for link in advance.links]
    customer = advance.customer
    entity, entity_id = ("customer", customer.id) if customer else ("order", orders[0].id)
    activity.log(
        db, user, entity, entity_id, action,
        label=customer.name if customer else activity.order_label(orders[0]),
        amount=advance.amount, suits=[o.order_number or str(o.id) for o in orders], **details,
    )


@router.post("/advances", response_model=schemas.AdvanceOut)
def add_advance(data: schemas.AdvanceCreate, db: Session = Depends(get_db), user=Depends(STAFF)):
    """Money received before the bill, for one or several suits of a customer."""
    orders = advances.check_orders(db, data.order_ids)
    advance = advances.create(
        db, user, orders, data.amount, data.received_on or services.today_ist(),
        data.method, (data.note or "").strip() or None,
    )
    log_advance(db, user, advance, "advance_added")
    db.commit()
    return get_advance_or_404(db, advance.id).summary()


@router.patch("/advances/{advance_id}", response_model=schemas.AdvanceOut)
def update_advance(
    advance_id: int, data: schemas.AdvanceUpdate, db: Session = Depends(get_db), user=Depends(STAFF)
):
    advance = get_advance_or_404(db, advance_id)
    changes = data.model_dump(exclude_unset=True)
    touched = [link.order for link in advance.links]
    fields = ("amount", "received_on", "method", "note")
    before = activity.snapshot(advance, fields)

    order_ids = changes.pop("order_ids", None)
    if order_ids is not None and set(order_ids) != {o.id for o in touched}:
        orders = advances.check_orders(db, order_ids, keep={o.id for o in touched})
        if any(o.customer_id != advance.customer_id for o in orders):
            services.conflict("advance_other_customer", "One advance can only be for suits of the same customer.")
        touched = advances.set_orders(db, advance, orders)
        db.flush()
    if changes.get("amount") is None:
        changes.pop("amount", None)
    if changes.get("amount", advance.amount) != advance.amount:
        advances.check_changeable(advance)
    for key, value in changes.items():
        setattr(advance, key, value)
    advances.rebalance(db, touched)
    log_advance(db, user, advance, "advance_changed",
                changes=activity.changes(before, activity.snapshot(advance, fields)))
    db.commit()
    return get_advance_or_404(db, advance_id).summary()


@router.delete("/advances/{advance_id}")
def delete_advance(advance_id: int, db: Session = Depends(get_db), user=Depends(STAFF)):
    advance = get_advance_or_404(db, advance_id)
    log_advance(db, user, advance, "advance_deleted")
    advances.remove(db, advance)
    db.commit()
    return {"message": "Advance deleted"}


# ---------------------------------------------------------------- Bills

def get_bill_or_404(db: Session, bill_id: int) -> models.Bill:
    bill = db.get(models.Bill, bill_id)
    if not bill:
        raise HTTPException(status_code=404, detail="Bill not found")
    return bill


@router.get("/bills", response_model=List[schemas.BillResponse])
def list_bills(
    customer_id: Optional[int] = None,
    status: Optional[str] = None,
    db: Session = Depends(get_db),
    user=Depends(STAFF),
):
    query = db.query(models.Bill).options(selectinload(models.Bill.orders))
    if customer_id:
        query = query.filter(models.Bill.customer_id == customer_id)
    if status:
        query = query.filter(models.Bill.status == status)
    return [services.bill_response(b) for b in query.order_by(models.Bill.id.desc()).all()]


@router.get("/bills/{bill_id}", response_model=schemas.BillResponse)
def get_bill(bill_id: int, db: Session = Depends(get_db), user=Depends(STAFF)):
    return services.bill_response(get_bill_or_404(db, bill_id))


@router.post("/bills", response_model=schemas.BillResponse)
def create_bill(data: schemas.BillCreate, db: Session = Depends(get_db), user=Depends(OWNER)):
    get_customer_or_404(db, data.customer_id)
    issued_on = data.issued_on or date.today()
    bill = models.Bill(
        bill_number=services.next_bill_number(db, issued_on),
        customer_id=data.customer_id,
        discount=data.discount,
        status="draft",
        issued_on=issued_on,
        created_by=user.id,
    )
    db.add(bill)
    db.flush()
    services.set_bill_lines(db, bill, data.lines)
    db.flush()
    db.refresh(bill)
    advances.rebalance(db, bill.orders)
    summary = services.bill_response(bill)
    activity.log(db, user, "bill", bill.id, "created", label=f"{bill.bill_number} {bill.customer.name}", suits=len(summary["lines"]), amount_due=summary["amount_due"])
    db.commit()
    return services.bill_response(get_bill_or_404(db, bill.id))


@router.patch("/bills/{bill_id}", response_model=schemas.BillResponse)
def update_bill(bill_id: int, data: schemas.BillUpdate, db: Session = Depends(get_db), user=Depends(OWNER)):
    bill = get_bill_or_404(db, bill_id)
    if bill.status == "paid":
        services.conflict("bill_paid", "A paid bill can't be changed. Mark it unpaid first.")
    touched = list(bill.orders)  # also suits that are taken off the bill
    if data.lines is not None:
        if not data.lines:
            raise HTTPException(status_code=422, detail="A bill needs at least one suit.")
        services.set_bill_lines(db, bill, data.lines)
    if data.discount is not None:
        bill.discount = data.discount
    db.flush()
    db.refresh(bill)
    advances.rebalance(db, touched + list(bill.orders))
    summary = services.bill_response(bill)
    activity.log(db, user, "bill", bill.id, "updated", label=f"{bill.bill_number} {bill.customer.name}", suits=len(summary["lines"]), amount_due=summary["amount_due"])
    db.commit()
    return services.bill_response(get_bill_or_404(db, bill_id))


@router.post("/bills/combine", response_model=schemas.BillResponse)
def combine_bills(data: schemas.BillCombine, db: Session = Depends(get_db), user=Depends(OWNER)):
    """Puts the suits of several unpaid bills of one customer on one new bill
    (prices and discounts kept), so the customer gets a single bill to pay."""
    ids = list(dict.fromkeys(data.bill_ids))
    if len(ids) < 2:
        raise HTTPException(status_code=422, detail="Choose at least two bills to combine.")
    bills = [get_bill_or_404(db, bill_id) for bill_id in ids]
    if len({bill.customer_id for bill in bills}) != 1:
        services.conflict("bills_other_customer", "Only bills of the same customer can be combined.")
    paid = [bill.bill_number for bill in bills if bill.status == "paid"]
    if paid:
        services.conflict("bill_paid", f"Paid bills can't be combined: {', '.join(paid)}.")

    issued_on = date.today()
    combined = models.Bill(
        bill_number=services.next_bill_number(db, issued_on),
        customer_id=bills[0].customer_id,
        discount=sum(bill.discount or 0 for bill in bills),
        status="draft",
        issued_on=issued_on,
        created_by=user.id,
    )
    db.add(combined)
    db.flush()
    for bill in bills:
        for order in list(bill.orders):
            order.bill_id = combined.id
            order.billed_date = issued_on
        activity.log(db, user, "bill", bill.id, "combined", label=f"{bill.bill_number} {bill.customer.name}", into=combined.bill_number)
    db.flush()
    for bill in bills:
        db.refresh(bill)
        db.delete(bill)
    db.flush()
    db.refresh(combined)
    advances.rebalance(db, combined.orders)
    summary = services.bill_response(combined)
    activity.log(
        db, user, "bill", combined.id, "created",
        label=f"{combined.bill_number} {combined.customer.name}",
        suits=len(summary["lines"]), amount_due=summary["amount_due"],
        combined_from=[bill.bill_number for bill in bills],
    )
    db.commit()
    return services.bill_response(get_bill_or_404(db, combined.id))


@router.post("/bills/{bill_id}/sent", response_model=schemas.BillResponse)
def mark_sent(bill_id: int, db: Session = Depends(get_db), user=Depends(OWNER)):
    bill = get_bill_or_404(db, bill_id)
    if bill.status == "draft":
        bill.status = "sent"
        activity.log(db, user, "bill", bill.id, "sent", label=f"{bill.bill_number} {bill.customer.name}")
        db.commit()
    return services.bill_response(get_bill_or_404(db, bill_id))


@router.post("/bills/{bill_id}/paid", response_model=schemas.BillResponse)
def mark_paid(bill_id: int, data: schemas.BillPaid, db: Session = Depends(get_db), user=Depends(STAFF)):
    bill = get_bill_or_404(db, bill_id)
    if bill.status != "paid":
        advances.rebalance(db, bill.orders)
    services.mark_bill_paid(bill, data.paid_on or services.today_ist())
    amount = sum(o.final_payment_amount or 0 for o in bill.orders)
    advances.rebalance(db, bill.orders)  # anything above the price can go to open suits
    activity.log(db, user, "bill", bill.id, "paid", label=f"{bill.bill_number} {bill.customer.name}", paid_on=bill.paid_on, amount=amount)
    db.commit()
    return services.bill_response(get_bill_or_404(db, bill_id))


@router.post("/bills/{bill_id}/unpaid", response_model=schemas.BillResponse)
def mark_unpaid(bill_id: int, db: Session = Depends(get_db), user=Depends(STAFF)):
    bill = get_bill_or_404(db, bill_id)
    services.mark_bill_unpaid(bill)
    advances.rebalance(db, bill.orders)
    activity.log(db, user, "bill", bill.id, "unpaid", label=f"{bill.bill_number} {bill.customer.name}")
    db.commit()
    return services.bill_response(get_bill_or_404(db, bill_id))


@router.delete("/bills/{bill_id}")
def delete_bill(bill_id: int, db: Session = Depends(get_db), user=Depends(OWNER)):
    bill = get_bill_or_404(db, bill_id)
    if bill.status == "paid":
        services.conflict("bill_paid", "A paid bill can't be deleted. Mark it unpaid first.")
    orders = list(bill.orders)
    for order in orders:
        order.bill_id = None
        order.final_total = None
        order.billed_date = None
    activity.log(db, user, "bill", bill.id, "deleted", label=f"{bill.bill_number} {bill.customer.name}")
    db.flush()
    db.delete(bill)
    advances.rebalance(db, orders)
    db.commit()
    return {"message": "Bill deleted"}


# ---------------------------------------------------------------- Settings

SETTING_KEYS = list(schemas.AppSettings.model_fields)


@router.get("/settings", response_model=schemas.AppSettings)
def get_settings(db: Session = Depends(get_db), user=Depends(STAFF)):
    rows = {row.key: row.value for row in db.query(models.AppSetting).all()}
    return {key: rows.get(key) for key in SETTING_KEYS}


@router.put("/settings", response_model=schemas.AppSettings)
def save_settings(data: schemas.AppSettings, db: Session = Depends(get_db), user=Depends(OWNER)):
    before = {row.key: row.value for row in db.query(models.AppSetting).all()}
    after = {}
    for key, value in data.model_dump().items():
        row = db.get(models.AppSetting, key)
        value = value.strip() if isinstance(value, str) and value.strip() else None
        if row:
            row.value = value
        else:
            db.add(models.AppSetting(key=key, value=value))
        after[key] = value
    activity.log(db, user, "settings", None, "updated",
                 changes=activity.changes({k: before.get(k) for k in after}, after))
    db.commit()
    return get_settings(db, user)
