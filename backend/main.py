import traceback
import csv
import io
import os
import re
import sqlite3
import tempfile
from datetime import date, datetime

from dotenv import load_dotenv
load_dotenv()

from fastapi import FastAPI, UploadFile, File, HTTPException, Depends, Response
from fastapi.responses import FileResponse, StreamingResponse
from fastapi.middleware.cors import CORSMiddleware
from sqlalchemy import func, text
from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import Session, selectinload
from starlette.background import BackgroundTask
from typing import List

import advances, models, schemas, services
import photos as photo_service
from database import IS_SQLITE, SessionLocal, engine, get_db, make_engine
from db_copy import copy_database
from pdf_processor import (
    convert_all_pdf_pages_to_images,
    convert_pdf_page_to_image
)
from vision_service import extract_order_from_image
import activity
from auth import EDITORS, OWNER, STAFF, VIEWERS
from auth_routes import router as auth_router
from customer_routes import router as customer_router
from salary_routes import router as salary_router
from measurement_routes import router as measurement_router, save_items
from employee_routes import router as employee_router
from work_routes import roll_over_tasks, router as work_router, set_stage
from content_routes import router as content_router
from photo_routes import delete_order_photos, router as photo_router


# ---------------------------------------------------------
# DATABASE VERSION CHECK
# Tables are created / changed by migrations, not on startup:
#   cd backend && alembic upgrade head
# The app needs at least migration 0010 (advances for one or several suits).
# 0008 (unique order numbers) comes after it, once duplicates are fixed in the app.
# ---------------------------------------------------------

def current_migration():
    from alembic.runtime.migration import MigrationContext

    with engine.connect() as connection:
        return MigrationContext.configure(connection).get_current_revision()


DB_REVISION = current_migration()

if DB_REVISION not in ("0010", "0008"):
    if IS_SQLITE:
        raise RuntimeError(
            "The database needs to be upgraded. Back up boutique.db, then run "
            "'alembic upgrade 0010' in the backend folder and reload the app."
        )
    raise RuntimeError(
        f"The Postgres database is at version {DB_REVISION!r}, not 0010/0008. Run "
        "'alembic upgrade 0010' with DATABASE_URL set to it; if it is new and empty, "
        "fill it first with: python migrate_to_postgres.py path/to/boutique.db"
    )


# Advances saved by the previous version between the 0010 upgrade and this start.
with SessionLocal() as _session:
    advances.adopt_loose(_session)


app = FastAPI(
    title="PDF Order Analyzer API",
    description="Backend service for processing multi-page Fab_art Studio order form PDFs."
)


# Authentication routes
app.include_router(
    auth_router,
    prefix="/api/v1"
)

# Customers, bills and boutique settings
app.include_router(customer_router)

# Team (employees) and the activity log
app.include_router(employee_router)

# Work: tasks for employees and order stages
app.include_router(work_router)

# Social media content plan
app.include_router(content_router)

# Photos on orders (stored on Cloudinary)
app.include_router(photo_router)

# Monthly salaries, for profit in the reports (owner only)
app.include_router(salary_router)

# Dress parts and measurements
app.include_router(measurement_router)


# CORS
app.add_middleware(
    CORSMiddleware,
    allow_origins=["*"],
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"],
    # Lets the browser read the backup's file name.
    expose_headers=["Content-Disposition"],
)


# ---------------------------------------------------------
# PUBLIC ENDPOINT
# ---------------------------------------------------------

@app.get("/")
def read_root():
    return {
        "status": "ok",
        "message": "PDF Order Analyzer backend with SQLite is online!"
    }


# ---------------------------------------------------------
# PROTECTED ENDPOINTS
# ---------------------------------------------------------

# 1. Health Check PDF Upload Test
@app.post("/api/v1/health-check-upload")
async def health_check_upload(
    file: UploadFile = File(...),
    current_user: models.Employee = Depends(STAFF)
):
    """Validates uploaded file format before feeding into vision pipelines."""

    if not file.filename.endswith(".pdf"):
        raise HTTPException(
            status_code=400,
            detail="File must be a PDF"
        )

    contents = await file.read()

    return {
        "filename": file.filename,
        "size_bytes": len(contents),
        "status": "ready_for_processing"
    }


# The social media manager sees orders and progress, but not money or phones.
MONEY_FIELDS = (
    "advance_amount", "estimated_total", "final_total", "final_payment_amount",
    "received", "balance",
)


# Things the boutique manager may not change (money is the owner's / uploader's).
PAYMENT_INPUTS = ("advance_amount", "advance_date", "estimated_total", "paid_in_full", "paid_total", "paid_on")
ADVANCE_INPUTS = ("advance_amount", "advance_date", "advance_order_ids", "advance_for_all_new")


def for_viewer(order, user):
    """No money for the social media person and the boutique manager; the
    social media person doesn't get phone numbers either."""
    data = schemas.OrderResponse.model_validate(order)
    if user.role not in ("social_media", "manager"):
        return data
    hidden = {field: None for field in MONEY_FIELDS}
    hidden.update(
        received=0, payment_state="none", advance_date=None, advances=[], billed_date=None,
        final_payment_date=None, bill_id=None, bill_number=None, bill_status=None,
    )
    if user.role == "social_media":
        hidden["contact_number"] = None
        if data.customer:
            hidden["customer"] = data.customer.model_copy(update={"phone": None})
    return data.model_copy(update=hidden)


# 2. Fetch all saved orders
@app.get(
    "/api/v1/orders",
    response_model=List[schemas.OrderResponse]
)
def get_orders(
    db: Session = Depends(get_db),
    current_user: models.Employee = Depends(VIEWERS)
):
    """Retrieves all stored boutique orders from SQLite."""
    roll_over_tasks(db)  # unfinished steps move to today

    orders = (
        db.query(models.Order)
        .options(
            selectinload(models.Order.customer),
            selectinload(models.Order.bill).selectinload(models.Bill.orders),
            selectinload(models.Order.tasks).selectinload(models.OrderTask.employee),
            selectinload(models.Order.content),
        )
        .all()
    )

    return [for_viewer(order, current_user) for order in orders]


# 3. Seed dummy data
@app.post(
    "/api/v1/orders/test-seed",
    response_model=schemas.OrderResponse
)
def create_test_order(
    db: Session = Depends(get_db),
    current_user: models.Employee = Depends(OWNER)
):
    """Creates a dummy order to verify database read/write functionality."""

    new_order = models.Order(
        filename="sample_order_001.pdf",
        order_number="26833",
        customer_name="Sunita Devi",
        additional_info="(Vandana)",
        order_date=date(2026, 8, 16),
        deliver_date=date(2026, 8, 27),
        what_to_design="Beta Ka Salwar",
        needs_review=False
    )

    db.add(new_order)
    db.commit()
    db.refresh(new_order)

    return new_order


# 4. Convert PDF page to image
@app.post("/api/v1/convert-pdf-to-image")
async def render_pdf_as_image(
    file: UploadFile = File(...),
    page_number: int = 0,
    current_user: models.Employee = Depends(STAFF)
):
    """Converts a chosen PDF page into a high-resolution PNG."""

    if not file.filename.endswith(".pdf"):
        raise HTTPException(
            status_code=400,
            detail="File must be a PDF"
        )

    try:
        pdf_bytes = await file.read()

        pil_image = convert_pdf_page_to_image(
            pdf_bytes,
            page_number=page_number,
            dpi=300
        )

        img_io = io.BytesIO()
        pil_image.save(img_io, "PNG")
        img_io.seek(0)

        return StreamingResponse(
            img_io,
            media_type="image/png"
        )

    except ValueError as ve:
        raise HTTPException(
            status_code=400,
            detail=str(ve)
        )

    except Exception as e:
        raise HTTPException(
            status_code=500,
            detail=str(e)
        )


# 5. Analyze uploaded order PDF
@app.post(
    "/api/v1/analyze-order-pdf",
    response_model=List[schemas.OrderScan]
)
async def analyze_order_pdf(
    file: UploadFile = File(...),
    current_user: models.Employee = Depends(STAFF)
):
    """
    Converts every page in an uploaded PDF to high-resolution images,
    runs Gemini analysis on each page, and returns the extracted
    order data without saving anything to SQLite.
    """

    if not file.filename.lower().endswith(".pdf"):
        raise HTTPException(
            status_code=400,
            detail="File must be a PDF"
        )

    try:
        print("STEP 1: Reading PDF", flush=True)
        pdf_bytes = await file.read()

        # Convert every page
        print("STEP 2: Converting PDF pages", flush=True)
        page_images = convert_all_pdf_pages_to_images(
            pdf_bytes,
            dpi=300
        )

        print(f"STEP 3: Converted {len(page_images)} pages", flush=True)
        extracted_orders = []

        # Check proxy environment variables
        import os

        for name in (
            "HTTP_PROXY", "HTTPS_PROXY", "ALL_PROXY", "NO_PROXY",
            "http_proxy", "https_proxy", "all_proxy", "no_proxy"
        ):
            print(
                f"WEB APP {name}:",
                "SET" if os.getenv(name) else "NOT SET",
                flush=True
            )

        # Analyze every page
        for index, image in enumerate(page_images):
            print(f"STEP 4: Calling Gemini for page {index + 1}", flush=True)

            extracted_data = extract_order_from_image(image)
            print(f"STEP 5: Gemini completed page {index + 1}", flush=True)

            order_data = schemas.OrderScan(
                filename=f"{file.filename} (Page {index + 1})",
                **extracted_data.model_dump()
            )

            extracted_orders.append(order_data)

        return extracted_orders

    except Exception as e:
        traceback.print_exc()
        raise HTTPException(
            status_code=500,
            detail=str(e)
        )

# 6. Save reviewed orders
@app.post(
    "/api/v1/orders/bulk-save",
    response_model=List[schemas.OrderResponse]
)
def bulk_save_orders(
    orders: List[schemas.OrderCreate],
    db: Session = Depends(get_db),
    current_user: models.Employee = Depends(EDITORS)
):
    """
    Saves reviewed orders to SQLite.

    Orders are only saved after the user has reviewed,
    edited, or deleted pages on the frontend.
    """

    if not orders:
        raise HTTPException(
            status_code=400,
            detail="No orders provided"
        )

    if any(not order.order_number for order in orders):
        raise HTTPException(
            status_code=422,
            detail={
                "code": "order_number_required",
                "numbers": [],
                "message": "Every order needs an order number.",
            },
        )

    duplicates = find_duplicate_numbers(db, [order.order_number for order in orders])
    if duplicates:
        raise HTTPException(
            status_code=409,
            detail={
                "code": "duplicate_order_numbers",
                "numbers": duplicates,
                "message": "These order numbers are already used: " + ", ".join(duplicates),
            },
        )

    saved_orders = []
    money = []  # (order, its advance inputs, its paid-in-full inputs)

    try:
        for order in orders:
            values = order.model_dump()
            paid = (values.pop("paid_in_full"), values.pop("paid_total"), values.pop("paid_on"))
            values.pop("items", None)
            advance = {field: values.pop(field) for field in ADVANCE_INPUTS}
            if current_user.role == "manager":  # no money for the boutique manager
                paid, advance = (False, None, None), {}
                for field in PAYMENT_INPUTS:
                    values.pop(field, None)
            customer = services.resolve_customer(
                db,
                customer_id=values.pop("customer_id"),
                name=values.get("customer_name"),
                phone=values.get("contact_number"),
            )
            db_order = models.Order(**values, customer_id=customer.id if customer else None)
            db.add(db_order)
            db.flush()
            money.append((db_order, advance, paid))
            if order.items:
                save_items(db, current_user, db_order, order.items)
            saved_orders.append(db_order)

        # Advances once every suit exists: one can be for several of them.
        for db_order, advance, _paid in money:
            if not advance.get("advance_amount"):
                continue
            ids = [db_order.id, *advance["advance_order_ids"]]
            if advance["advance_for_all_new"] and db_order.customer_id:
                ids += [o.id for o in saved_orders if o.customer_id == db_order.customer_id]
            advances.create(
                db, current_user, advances.check_orders(db, ids),
                advance["advance_amount"], advance["advance_date"],
            )
        for db_order, _advance, paid in money:
            if paid[0]:
                services.set_paid_in_full(db_order, True, paid[1], paid[2])
                advances.rebalance(db, [db_order])
            activity.log(
                db, current_user, "order", db_order.id, "created",
                label=activity.order_label(db_order),
                source="upload" if db_order.filename else "manual",
                file=db_order.filename,
                paid_in_full=db_order.final_total if paid[0] else None,
            )

        # Commit everything together
        db.commit()

        # Refresh to get IDs and created_at
        for order in saved_orders:
            db.refresh(order)

        return saved_orders

    except HTTPException:
        db.rollback()
        raise

    except IntegrityError:
        db.rollback()
        raise HTTPException(
            status_code=409,
            detail={
                "code": "duplicate_order_numbers",
                "numbers": [],
                "message": "An order number is already used.",
            },
        )

    except Exception as e:
        db.rollback()

        raise HTTPException(
            status_code=500,
            detail=f"Failed to save orders: {str(e)}"
        )


def find_duplicate_numbers(db: Session, numbers, exclude_id=None):
    """Order numbers that are repeated in `numbers` or already saved."""
    seen, repeated = set(), set()
    for number in numbers:
        if not number:
            continue
        if number in seen:
            repeated.add(number)
        seen.add(number)
    if seen:
        query = db.query(models.Order.order_number).filter(
            models.Order.order_number.in_(seen)
        )
        if exclude_id is not None:
            query = query.filter(models.Order.id != exclude_id)
        repeated.update(row[0] for row in query.all())
    return sorted(repeated)


# Order-number / data problems for the "Order number check" screen
ORDER_NUMBER_FORMAT = re.compile(r"^\d{6}$")
ORDER_NUMBER_PARTS = re.compile(r"^(\d{2})(\d{2})(\d{2,3})$")


def month_from_order_number(order_number):
    """(2026, 10) for "261033" (YY MM NN), or None if the number doesn't follow that pattern."""
    match = ORDER_NUMBER_PARTS.match((order_number or "").strip())
    if not match or not 1 <= int(match.group(2)) <= 12:
        return None
    return 2000 + int(match.group(1)), int(match.group(2))


@app.get("/api/v1/orders/data-check")
def data_check(
    db: Session = Depends(get_db),
    current_user: models.Employee = Depends(STAFF),
):
    """Lists the problems that must be fixed before order numbers can be
    made unique, plus dates that look wrong."""

    orders = db.query(models.Order).order_by(models.Order.id).all()

    def as_dict(order):
        return schemas.OrderResponse.model_validate(order).model_dump(mode="json")

    groups = {}
    for order in orders:
        if order.order_number:
            groups.setdefault(order.order_number, []).append(order)

    duplicates = [
        {"order_number": number, "orders": [as_dict(o) for o in group]}
        for number, group in sorted(groups.items())
        if len(group) > 1
    ]
    missing = [as_dict(o) for o in orders if not o.order_number]
    unusual = [
        as_dict(o)
        for o in orders
        if o.order_number and not ORDER_NUMBER_FORMAT.match(o.order_number)
    ]

    date_problems = []
    for order in orders:
        reasons = []
        saved_year = order.created_at.year if order.created_at else datetime.now().year
        for field in ("order_date", "deliver_date"):
            value = getattr(order, field)
            if value and abs(value.year - saved_year) > 1:
                reasons.append(f"{field}_year")
        if order.order_date and order.deliver_date and order.deliver_date < order.order_date:
            reasons.append("delivery_before_order")
        if order.import_notes and "could not be read" in order.import_notes:
            reasons.append("unreadable_date")
        # Order numbers are YY MM NN (261033 = October 2026): the order date
        # should be in that month.
        number_month = month_from_order_number(order.order_number)
        if number_month and order.order_date and (order.order_date.year, order.order_date.month) != number_month:
            reasons.append("date_number_mismatch")
        if reasons:
            date_problems.append({"order": as_dict(order), "reasons": reasons})

    return {
        "unique_enforced": DB_REVISION == "0008",
        "duplicates": duplicates,
        "missing": missing,
        "unusual_format": unusual,
        "date_problems": date_problems,
        "blocking": len(duplicates) + len(missing),
    }


# How much of the free storage plans is used (owner only)
NEON_FREE_BYTES = 512 * 1024 * 1024  # Neon free plan: 0.5 GB per project


@app.get("/api/v1/admin/storage")
def storage_used(current_user: models.Employee = Depends(OWNER), db: Session = Depends(get_db)):
    if IS_SQLITE:
        path = engine.url.database
        database_bytes = os.path.getsize(path) if path and os.path.exists(path) else None
        database_limit = None
    else:
        database_bytes = db.execute(text("SELECT pg_database_size(current_database())")).scalar()
        database_limit = NEON_FREE_BYTES
    photo_count, photo_bytes = db.query(
        func.count(models.OrderPhoto.id), func.coalesce(func.sum(models.OrderPhoto.bytes), 0)
    ).one()
    return {
        "database": {"bytes": database_bytes, "limit_bytes": database_limit, "kind": engine.dialect.name},
        "photos": {"count": photo_count, "bytes": int(photo_bytes or 0)},
        "cloudinary": photo_service.usage(),
    }


# Download a consistent copy of the whole database (for backups on your PC)
@app.get("/api/v1/admin/backup")
def download_backup(current_user: models.Employee = Depends(OWNER), db: Session = Depends(get_db)):
    handle, temp_path = tempfile.mkstemp(suffix=".db")
    os.close(handle)

    if IS_SQLITE:
        db_path = engine.url.database
        if not db_path or not os.path.exists(db_path):
            os.remove(temp_path)
            raise HTTPException(status_code=500, detail="Database file not found")
        source = sqlite3.connect(db_path)
        target = sqlite3.connect(temp_path)
        try:
            source.backup(target)  # consistent copy, even while the app is writing
        finally:
            target.close()
            source.close()
    else:
        # Postgres (Neon): copy every table into a fresh SQLite file, so the
        # backup is the same kind of .db file as before and can be restored
        # with migrate_to_postgres.py.
        os.remove(temp_path)  # the copy needs an empty file
        backup_engine = make_engine(f"sqlite:///{temp_path}")
        try:
            copy_database(engine, backup_engine, log=lambda message: None)
        except Exception as error:
            traceback.print_exc()
            raise HTTPException(status_code=500, detail=f"Backup failed: {error}")
        finally:
            backup_engine.dispose()

    activity.log(db, current_user, "backup", None, "downloaded")
    db.commit()

    stamp = datetime.now().strftime("%Y-%m-%d_%H-%M")
    return FileResponse(
        temp_path,
        media_type="application/octet-stream",
        filename=f"boutique-backup-{stamp}.db",
        background=BackgroundTask(os.remove, temp_path),
    )


# 7. Export orders as CSV
@app.get("/api/v1/orders/export")
def export_orders_csv(
    db: Session = Depends(get_db),
    current_user: models.Employee = Depends(STAFF)
):
    """Exports all stored order records as a downloadable CSV."""

    orders = db.query(models.Order).all()

    output = io.StringIO()
    writer = csv.writer(output)

    # CSV header
    writer.writerow([
        "ID",
        "Filename",
        "Order Number",
        "Customer",
        "Name On Order",
        "Additional Info",
        "Contact Number",
        "Order Date",
        "Deliver Date",
        "What To Design",
        "Estimated Total",
        "Advance Amount",
        "Advance Date",
        "Bill Number",
        "Final Total",
        "Billed Date",
        "Final Payment",
        "Final Payment Date",
        "Received",
        "Balance",
        "Payment State",
        "Needs Review",
        "Created At",
    ])

    # CSV rows
    for o in orders:
        writer.writerow([
            o.id,
            o.filename,
            o.order_number,
            o.customer.name if o.customer else "",
            o.customer_name,
            o.additional_info,
            o.contact_number,
            o.order_date,
            o.deliver_date,
            o.what_to_design,
            o.estimated_total,
            o.advance_amount,
            o.advance_date,
            o.bill_number,
            o.final_total,
            o.billed_date,
            o.final_payment_amount,
            o.final_payment_date,
            o.received,
            o.balance,
            o.payment_state,
            o.needs_review,
            o.created_at,
        ])

    output.seek(0)

    return Response(
        content=output.getvalue(),
        media_type="text/csv",
        headers={
            "Content-Disposition":
                "attachment; filename=boutique_orders.csv"
        }
    )


# 8. Fetch a single order
@app.get(
    "/api/v1/orders/{order_id}",
    response_model=schemas.OrderResponse
)
def get_order_by_id(
    order_id: int,
    db: Session = Depends(get_db),
    current_user: models.Employee = Depends(VIEWERS)
):
    """Retrieves full details for a specific order."""
    roll_over_tasks(db)

    order = (
        db.query(models.Order)
        .filter(models.Order.id == order_id)
        .first()
    )

    if not order:
        raise HTTPException(
            status_code=404,
            detail=f"Order with ID {order_id} not found"
        )

    return for_viewer(order, current_user)


# 9. Update an order
@app.patch(
    "/api/v1/orders/{order_id}",
    response_model=schemas.OrderResponse
)
def update_order_field(
    order_id: int,
    order_update: schemas.OrderUpdate,
    db: Session = Depends(get_db),
    current_user: models.Employee = Depends(EDITORS)
):
    """Updates one or multiple fields for a saved order."""

    db_order = (
        db.query(models.Order)
        .filter(models.Order.id == order_id)
        .first()
    )

    if not db_order:
        raise HTTPException(
            status_code=404,
            detail=f"Order with ID {order_id} not found"
        )

    # Only update fields actually provided
    update_data = order_update.model_dump(
        exclude_unset=True
    )
    items = order_update.items if "items" in update_data else None
    update_data.pop("items", None)
    if current_user.role == "manager":
        for field in PAYMENT_INPUTS:
            update_data.pop(field, None)

    if "order_number" in update_data and not update_data["order_number"]:
        raise HTTPException(
            status_code=422,
            detail={
                "code": "order_number_required",
                "numbers": [],
                "message": "Every order needs an order number.",
            },
        )

    if update_data.get("customer_id"):
        services.resolve_customer(db, customer_id=update_data["customer_id"])
    if "customer_id" in update_data and db_order.bill_id and update_data["customer_id"] != db_order.customer_id:
        services.conflict(
            "order_already_billed",
            "This suit is on a bill. Remove it from the bill before changing the customer.",
        )

    new_number = update_data.get("order_number")
    if new_number and new_number != db_order.order_number:
        if find_duplicate_numbers(db, [new_number], exclude_id=order_id):
            raise HTTPException(
                status_code=409,
                detail={
                    "code": "duplicate_order_numbers",
                    "numbers": [new_number],
                    "message": f"Order number {new_number} is already used.",
                },
            )

    new_status = update_data.pop("status", None)
    paid = update_data.pop("paid_in_full", None)
    paid_total = update_data.pop("paid_total", None)
    paid_on = update_data.pop("paid_on", None)
    tracked = list(update_data.keys()) + (list(services.PAID_FIELDS) if paid is not None else [])
    before = activity.snapshot(db_order, tracked)
    advance = {f: update_data.pop(f) for f in ("advance_amount", "advance_date") if f in update_data}
    if "customer_id" in update_data and update_data["customer_id"] != db_order.customer_id:
        if any(len(link.advance.links) > 1 for link in db_order.advance_links):
            services.conflict(
                "advance_shared_customer",
                "This suit shares an advance with other suits. Take it off that advance first.",
            )
        for link in db_order.advance_links:
            link.advance.customer_id = update_data["customer_id"]
    for key, value in update_data.items():
        setattr(db_order, key, value)
    if advance:
        advances.set_single(db, current_user, db_order, advance)
    if paid is not None:
        services.set_paid_in_full(db_order, paid, paid_total, paid_on)
    changed = activity.changes(before, activity.snapshot(db_order, tracked))
    if changed:
        activity.log(
            db, current_user, "order", db_order.id, "updated",
            label=activity.order_label(db_order),
            changes=changed,
        )
    if new_status:
        set_stage(db, current_user, db_order, new_status)
    if db_order.advance_links and (paid is not None or new_status or "estimated_total" in update_data):
        advances.rebalance(db, [db_order])
    if items is not None:
        save_items(db, current_user, db_order, items)

    try:
        db.commit()
    except IntegrityError:
        db.rollback()
        raise HTTPException(
            status_code=409,
            detail={
                "code": "order_number_required",
                "numbers": [],
                "message": "Every order needs its own order number.",
            },
        )
    db.refresh(db_order)

    return for_viewer(db_order, current_user)


# 10. Delete an order
@app.delete("/api/v1/orders/{order_id}")
def delete_order(
    order_id: int,
    db: Session = Depends(get_db),
    current_user: models.Employee = Depends(OWNER),
):
    order = (
        db.query(models.Order)
        .filter(models.Order.id == order_id)
        .first()
    )

    if order is None:
        raise HTTPException(status_code=404, detail="Order not found")

    if order.bill_id:
        services.conflict(
            "order_already_billed",
            f"This suit is on bill {order.bill.bill_number}. Remove it from the bill first.",
        )

    activity.log(
        db, current_user, "order", order.id, "deleted",
        label=activity.order_label(order),
        design=order.what_to_design,
        photos=len(order.photos) or None,
    )
    delete_order_photos(order)
    sharing = advances.release_order(db, order)
    db.delete(order)
    if sharing:
        advances.rebalance(db, sharing)
    db.commit()

    return {"message": "Order deleted successfully"}
