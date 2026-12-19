from datetime import date, datetime
from typing import Any, Dict, List, Literal, Optional

from pydantic import BaseModel, ConfigDict, Field, field_validator, model_validator

from cleaning import (
    blank,
    clean_text,
    normalize_order_number,
    parse_amount,
    parse_date,
)


# Schema used by Gemini Structured Output (raw hand-written text, all strings)
class OrderFormExtraction(BaseModel):
    customer_name: Optional[str] = Field(
        None,
        description="Name written next to NAME -"
    )

    additional_info: Optional[str] = Field(
        None,
        description="Text under ADDITIONAL INFO e.g. (Vandana)"
    )

    order_date: Optional[str] = Field(
        None,
        description="Date next to ORDER DATE"
    )

    deliver_date: Optional[str] = Field(
        None,
        description="Date next to DELIVER DATE"
    )

    order_number: Optional[str] = Field(
        None,
        description="Order number next to ORDER NUMBER"
    )

    contact_number: Optional[str] = Field(
        None,
        description="Phone number next to CONTACT NUMBER"
    )

    what_to_design: Optional[str] = Field(
        None,
        description="Text written under WHAT TO DESIGN section e.g. Beta Ka Salwar"
    )

    advance_payment: Optional[str] = Field(
        None,
        description="Amount in ADVANCE PAYMENT box"
    )

    total_amount: Optional[str] = Field(
        None,
        description="Amount in TOTAL box"
    )

    needs_review: bool = Field(
        False,
        description="Set to True if any key handwritten field is illegible or unclear"
    )


# What the scan endpoint returns: raw extraction + which page it came from.
# advance_payment -> the order's advance_amount, total_amount -> estimated_total.
class OrderScan(OrderFormExtraction):
    filename: Optional[str] = None


TEXT_FIELDS = ("customer_name", "additional_info", "contact_number", "what_to_design", "filename")
DATE_FIELDS = ("order_date", "deliver_date", "advance_date", "trial_date")
AMOUNT_FIELDS = ("advance_amount", "estimated_total")


def _is_unclear(value):
    return isinstance(value, str) and value.strip().upper() == "UNCLEAR"


def _clean_order_input(data, partial):
    """Cleans incoming order values. Anything that can't be understood becomes
    empty, the order is flagged for review and a note says what was wrong."""
    if not isinstance(data, dict):
        return data
    data = dict(data)
    notes = []
    unclear = False

    def present(field):
        return field in data or not partial

    if present("order_number"):
        raw = data.get("order_number")
        unclear |= _is_unclear(raw)
        number, note = normalize_order_number(raw)
        data["order_number"] = number
        if note:
            notes.append(note)

    for field in TEXT_FIELDS:
        if present(field):
            raw = data.get(field)
            unclear |= _is_unclear(raw)
            data[field] = clean_text(raw)

    for field in DATE_FIELDS:
        if present(field):
            raw = data.get(field)
            parsed = parse_date(raw)
            if parsed is None and not blank(raw):
                notes.append(f"{field} '{raw}' could not be read")
                unclear = True
            unclear |= _is_unclear(raw)
            data[field] = parsed

    for field in AMOUNT_FIELDS:
        if present(field):
            raw = data.get(field)
            parsed = parse_amount(raw)
            if parsed is None and not blank(raw):
                notes.append(f"{field} '{raw}' is not a number")
                unclear = True
            unclear |= _is_unclear(raw)
            data[field] = parsed

    # An advance without a date is dated with the order date.
    if not partial and data.get("advance_amount") is not None and not data.get("advance_date"):
        data["advance_date"] = data.get("order_date") or date.today()

    if unclear and not partial:
        data["needs_review"] = True
    if notes:
        data["import_notes"] = "; ".join(notes)
    return data


# ---------------------------------------------------------------- Orders

# ---------------------------------------------------------------- Parts and measurements

Unit = Literal["in", "cm"]


class ExtraMeasurement(BaseModel):
    label: str = Field(max_length=60)
    value: str = Field(max_length=40)
    unit: Optional[Unit] = None


class OrderItemIn(BaseModel):
    id: Optional[int] = None  # an existing part of this order
    part: str = Field(min_length=1, max_length=40)
    unit: Unit = "in"  # for measurements without their own unit below
    values: Dict[str, Optional[str]] = {}
    units: Dict[str, Unit] = {}  # each measurement's unit: {"length": "in", "chest": "cm"}
    extras: List[ExtraMeasurement] = []
    note: Optional[str] = Field(None, max_length=500)
    # The saved measurement set it was filled from (when picked from the customer's history).
    from_measurement_id: Optional[int] = None


class OrderItemOut(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: int
    order_id: int
    part: str
    position: int = 0
    unit: str = "in"
    values: Dict[str, str] = {}
    units: Dict[str, str] = {}
    extras: List[ExtraMeasurement] = []
    note: Optional[str] = None
    from_measurement_id: Optional[int] = None
    measured_on: Optional[date] = None
    updated_at: Optional[datetime] = None


class MeasurementIn(BaseModel):
    part: str = Field(min_length=1, max_length=40)
    unit: Unit = "in"
    values: Dict[str, Optional[str]] = {}
    units: Dict[str, Unit] = {}
    extras: List[ExtraMeasurement] = []
    note: Optional[str] = Field(None, max_length=500)
    taken_on: Optional[date] = None


class MeasurementOut(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: int
    customer_id: int
    part: str
    unit: str = "in"
    values: Dict[str, str] = {}
    units: Dict[str, str] = {}
    extras: List[ExtraMeasurement] = []
    note: Optional[str] = None
    taken_on: date
    taken_by_name: Optional[str] = None
    order_id: Optional[int] = None
    order_number: Optional[str] = None
    created_at: Optional[datetime] = None


class PartField(BaseModel):
    key: str = Field(pattern=r"^[a-z0-9_]{1,40}$")
    en: str = Field(min_length=1, max_length=40)
    hi: str = Field("", max_length=40)


class PartFieldOut(PartField):
    extra: bool = False  # added by the owner (not part of the built-in list)


class PartDef(BaseModel):
    key: str = Field(pattern=r"^[a-z0-9_]{1,40}$")
    en: str = Field(min_length=1, max_length=60)
    hi: str = Field("", max_length=60)
    fields: List[PartField] = []


class PartOut(PartDef):
    builtin: bool = False
    fields: List[PartFieldOut] = []


class PartsCatalog(BaseModel):
    units: List[str]
    parts: List[PartOut]
    measurements: List[PartField] = []  # the standard ones, to build a new part from


class PartsCustom(BaseModel):
    """The owner's own parts, and extra measurements added to any part."""

    custom: List[PartDef] = []
    extra: Dict[str, List[PartField]] = {}


# ---------------------------------------------------------------- Advances

PayMethod = Literal["cash", "upi", "other"]


class AdvanceSuit(BaseModel):
    id: int
    order_number: Optional[str] = None
    used: int = 0  # how much of the advance counts on this suit


class AdvanceOut(BaseModel):
    id: int
    amount: int  # the whole advance
    used: int  # the part counted on this suit / bill
    received_on: Optional[date] = None
    method: Optional[str] = None
    note: Optional[str] = None
    orders: List[AdvanceSuit] = []


class AdvanceCreate(BaseModel):
    order_ids: List[int] = Field(min_length=1)
    amount: int = Field(gt=0)
    received_on: Optional[date] = None
    method: Optional[PayMethod] = None
    note: Optional[str] = Field(None, max_length=300)


class AdvanceUpdate(BaseModel):
    order_ids: Optional[List[int]] = Field(None, min_length=1)
    amount: Optional[int] = Field(None, gt=0)
    received_on: Optional[date] = None
    method: Optional[PayMethod] = None
    note: Optional[str] = Field(None, max_length=300)


class OrderCreate(BaseModel):
    filename: Optional[str] = None
    order_number: Optional[str] = None
    customer_id: Optional[int] = None
    customer_name: Optional[str] = None
    additional_info: Optional[str] = None
    contact_number: Optional[str] = None
    order_date: Optional[date] = None
    deliver_date: Optional[date] = None
    what_to_design: Optional[str] = None
    advance_amount: Optional[int] = None
    advance_date: Optional[date] = None
    estimated_total: Optional[int] = None
    trial_date: Optional[date] = None
    needs_review: bool = False
    import_notes: Optional[str] = None
    # Old orders paid without a bill: "already paid in full" (see services.set_paid_in_full).
    paid_in_full: Optional[bool] = None
    paid_total: Optional[int] = Field(None, ge=0)
    paid_on: Optional[date] = None
    # The advance above is also for these suits (saved before), and / or for
    # this customer's other suits saved in the same request.
    advance_order_ids: List[int] = []
    advance_for_all_new: bool = False
    # The parts of the order with their measurements. On update, the list
    # replaces the order's parts (send each kept part with its id).
    items: Optional[List["OrderItemIn"]] = None

    @model_validator(mode="before")
    @classmethod
    def clean(cls, data):
        return _clean_order_input(data, partial=False)


# PATCH: only the fields that were sent are changed.
# The final total and final payment are set through bills, or with
# paid_in_full for suits that were paid without a bill.
class OrderUpdate(BaseModel):
    order_number: Optional[str] = None
    customer_id: Optional[int] = None
    customer_name: Optional[str] = None
    additional_info: Optional[str] = None
    contact_number: Optional[str] = None
    order_date: Optional[date] = None
    deliver_date: Optional[date] = None
    what_to_design: Optional[str] = None
    advance_amount: Optional[int] = None
    advance_date: Optional[date] = None
    estimated_total: Optional[int] = None
    trial_date: Optional[date] = None
    status: Optional[Literal["received", "in_work", "ready", "delivered", "cancelled"]] = None
    ok_to_post: Optional[bool] = None
    needs_review: Optional[bool] = None
    # Old orders paid without a bill: "already paid in full" (see services.set_paid_in_full).
    paid_in_full: Optional[bool] = None
    paid_total: Optional[int] = Field(None, ge=0)
    paid_on: Optional[date] = None
    # The parts of the order with their measurements. On update, the list
    # replaces the order's parts (send each kept part with its id).
    items: Optional[List["OrderItemIn"]] = None

    @model_validator(mode="before")
    @classmethod
    def clean(cls, data):
        cleaned = _clean_order_input(data, partial=True)
        if isinstance(cleaned, dict):
            cleaned.pop("import_notes", None)
        return cleaned


class CustomerBrief(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: int
    name: str
    phone: Optional[str] = None


class PhotoOut(BaseModel):
    """A photo on an order. The urls point to Cloudinary (resized there)."""

    model_config = ConfigDict(from_attributes=True)

    id: int
    order_id: int
    kind: str
    note: Optional[str] = None
    url: Optional[str] = None
    thumb_url: Optional[str] = None
    width: Optional[int] = None
    height: Optional[int] = None
    created_at: Optional[datetime] = None


PHOTO_KIND_PATTERN = "^(fabric|design|finished|other)$"


class PhotoCreate(BaseModel):
    """What the phone sends back after uploading to Cloudinary."""

    public_id: str = Field(min_length=1, max_length=300)
    version: int
    signature: str = Field(min_length=1, max_length=100)
    width: Optional[int] = None
    height: Optional[int] = None
    bytes: Optional[int] = None
    kind: str = Field("fabric", pattern=PHOTO_KIND_PATTERN)
    note: Optional[str] = Field(None, max_length=200)


class PhotoUpdate(BaseModel):
    kind: Optional[str] = Field(None, pattern=PHOTO_KIND_PATTERN)
    note: Optional[str] = Field(None, max_length=200)


class OrderResponse(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: int
    filename: Optional[str] = None
    order_number: Optional[str] = None
    customer_id: Optional[int] = None
    customer: Optional[CustomerBrief] = None
    customer_name: Optional[str] = None
    additional_info: Optional[str] = None
    contact_number: Optional[str] = None
    order_date: Optional[date] = None
    deliver_date: Optional[date] = None
    what_to_design: Optional[str] = None

    advance_amount: Optional[int] = None
    advance_date: Optional[date] = None
    advances: List[AdvanceOut] = []
    estimated_total: Optional[int] = None
    final_total: Optional[int] = None
    billed_date: Optional[date] = None
    bill_id: Optional[int] = None
    bill_number: Optional[str] = None
    bill_status: Optional[str] = None
    final_payment_amount: Optional[int] = None
    final_payment_date: Optional[date] = None
    # Worked out on the server (see models.Order)
    received: int = 0
    balance: Optional[int] = None
    payment_state: str = "none"  # none | advance | billed | paid

    status: str = "received"
    status_confirmed: bool = True
    trial_date: Optional[date] = None
    delivered_at: Optional[datetime] = None
    progress: int = 0
    current_step: Optional[str] = None
    tasks: List["TaskOut"] = []
    ok_to_post: bool = False
    content: List["ContentBrief"] = []
    photos: List[PhotoOut] = []
    items: List[OrderItemOut] = []

    needs_review: bool = False
    import_notes: Optional[str] = None
    created_at: datetime


# ---------------------------------------------------------------- Customers

class CustomerCreate(BaseModel):
    name: str = Field(min_length=1)
    phone: Optional[str] = None
    notes: Optional[str] = None

    @model_validator(mode="before")
    @classmethod
    def clean(cls, data):
        if isinstance(data, dict):
            data = {**data, "name": clean_text(data.get("name")) or "", "phone": clean_text(data.get("phone"))}
        return data


class CustomerUpdate(BaseModel):
    name: Optional[str] = None
    phone: Optional[str] = None
    notes: Optional[str] = None

    @model_validator(mode="before")
    @classmethod
    def clean(cls, data):
        if isinstance(data, dict):
            data = dict(data)
            for field in ("name", "phone"):
                if field in data:
                    data[field] = clean_text(data[field])
        return data


class CustomerSummary(BaseModel):
    id: int
    name: str
    phone: Optional[str] = None
    notes: Optional[str] = None
    order_count: int
    last_order_date: Optional[date] = None
    total_value: int          # final totals, or estimates where not billed yet
    received: int             # money received so far
    balance_due: int          # billed but not yet paid
    unbilled_count: int       # orders without a bill
    created_at: datetime


class MergeRequest(BaseModel):
    other_id: int


# ---------------------------------------------------------------- Bills

class BillLineInput(BaseModel):
    order_id: int
    final_total: int = Field(ge=0)


class BillCreate(BaseModel):
    customer_id: int
    lines: List[BillLineInput] = Field(min_length=1)
    discount: int = Field(0, ge=0)
    issued_on: Optional[date] = None


class BillUpdate(BaseModel):
    lines: Optional[List[BillLineInput]] = None
    discount: Optional[int] = Field(None, ge=0)


class BillCombine(BaseModel):
    bill_ids: List[int] = Field(min_length=2)


class BillPaid(BaseModel):
    paid_on: Optional[date] = None


class BillLine(BaseModel):
    order_id: int
    order_number: Optional[str] = None
    what_to_design: Optional[str] = None
    order_date: Optional[date] = None
    final_total: int
    advance_amount: int
    photo_url: Optional[str] = None  # small picture of the suit, for the bill


class BillResponse(BaseModel):
    id: int
    bill_number: str
    customer: CustomerBrief
    discount: int
    status: str
    issued_on: date
    paid_on: Optional[date] = None
    lines: List[BillLine]
    subtotal: int
    advance_total: int
    advances: List[AdvanceOut] = []
    amount_due: int
    created_at: datetime


class CustomerDetail(CustomerSummary):
    orders: List[OrderResponse]
    bills: List[BillResponse]
    advances: List[AdvanceOut] = []
    extra_paid: int = 0  # received above the price of what was billed


# ---------------------------------------------------------------- Settings

class AppSettings(BaseModel):
    boutique_name: Optional[str] = None
    upi_id: Optional[str] = None
    phone: Optional[str] = None
    address: Optional[str] = None
    bill_note: Optional[str] = None


# ---------------------------------------------------------------- Team


Role = Literal["owner", "uploader", "manager", "worker", "social_media"]


Speciality = Literal["materials", "cutting", "machine", "handwork", "stitching", "final_check", "social_media"]


def _skills(value):
    if not value:
        return []
    if isinstance(value, list):
        return value
    try:
        import json

        return list(json.loads(value))
    except ValueError:
        return []


def _employee_dict(data):
    """Database row -> plain dict (skills decoded, PIN hidden)."""
    return {
        "id": data.id,
        "employee_code": data.employee_code,
        "name": data.name,
        "role": data.role,
        "color": data.color,
        "active": data.active,
        "skills": _skills(data.skills),
        "phone": data.phone,
        "has_pin": bool(data.pin_hash),
        "last_login_at": data.last_login_at,
        "created_at": data.created_at,
    }


class EmployeeBrief(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: int
    employee_code: Optional[str] = None
    name: str
    role: str
    color: Optional[str] = None
    active: bool = True
    skills: List[str] = []

    @model_validator(mode="before")
    @classmethod
    def from_row(cls, data):
        return _employee_dict(data) if hasattr(data, "pin_hash") else data


class EmployeeOut(EmployeeBrief):
    phone: Optional[str] = None
    has_pin: bool = False
    last_login_at: Optional[datetime] = None
    created_at: Optional[datetime] = None



HEX_COLOR = r"^#[0-9a-fA-F]{6}$"


class EmployeeCreate(BaseModel):
    name: str = Field(min_length=1)
    phone: str = Field(min_length=8)
    role: Role
    pin: str
    color: Optional[str] = Field(None, pattern=HEX_COLOR)
    skills: List[Speciality] = []


class EmployeeUpdate(BaseModel):
    name: Optional[str] = None
    phone: Optional[str] = None
    role: Optional[Role] = None
    color: Optional[str] = Field(None, pattern=HEX_COLOR)
    active: Optional[bool] = None
    skills: Optional[List[Speciality]] = None


class PinReset(BaseModel):
    pin: str


class ActivityOut(BaseModel):
    id: int
    actor: Optional[EmployeeBrief] = None
    entity: str
    entity_id: Optional[int] = None
    action: str
    label: Optional[str] = None
    details: Dict[str, Any] = {}
    created_at: datetime



# ---------------------------------------------------------------- Work tasks

TaskType = Literal[
    "materials", "cutting", "machine", "handwork", "stitching", "final_check", "social_media", "other"
]
TaskStatus = Literal["assigned", "in_progress", "done"]


class TaskOut(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: int
    order_id: int
    employee: Optional[EmployeeBrief] = None
    position: int = 0
    task: str
    order_item_id: Optional[int] = None  # the part this step is for
    note: Optional[str] = None
    status: str
    due_date: Optional[date] = None
    original_due_date: Optional[date] = None
    started_at: Optional[datetime] = None
    completed_at: Optional[datetime] = None
    created_at: Optional[datetime] = None


class TaskCreate(BaseModel):
    employee_id: Optional[int] = None
    order_item_id: Optional[int] = None
    task: TaskType
    due_date: Optional[date] = None
    note: Optional[str] = None


class TaskUpdate(BaseModel):
    employee_id: Optional[int] = None
    order_item_id: Optional[int] = None
    task: Optional[TaskType] = None
    due_date: Optional[date] = None
    note: Optional[str] = None
    status: Optional[TaskStatus] = None


class WorkOrder(BaseModel):
    """What a worker sees about the order: no money, no phone numbers."""

    id: int
    order_number: Optional[str] = None
    customer_name: Optional[str] = None
    additional_info: Optional[str] = None
    what_to_design: Optional[str] = None
    deliver_date: Optional[date] = None
    trial_date: Optional[date] = None
    status: str
    progress: int
    current_step: Optional[str] = None
    photos: List[PhotoOut] = []
    items: List[OrderItemOut] = []  # parts and measurements (no money)


class WaitingStep(BaseModel):
    task: str
    employee_name: Optional[str] = None
    status: str


class MyTask(TaskOut):
    order: WorkOrder
    # Earlier steps of the plan that aren't done yet ("waiting for cutting").
    waiting_for: List[WaitingStep] = []


class PlanCreate(BaseModel):
    """Several steps at once (e.g. from a template)."""

    steps: List[TaskCreate] = Field(min_length=1)


class StepOrder(BaseModel):
    task_ids: List[int]


class ConfirmStatus(BaseModel):
    order_ids: List[int] = Field(min_length=1)
    delivered: bool


class Workload(BaseModel):
    employee: EmployeeBrief
    open: int
    late: int


# ---------------------------------------------------------------- Social media content

ContentStage = Literal["idea", "planned", "shooting", "editing", "ready_to_post", "posted"]


# Early test data stored plain platform names; read them as targets.
_OLD_PLATFORMS = {"whatsapp_status": "whatsapp:status"}


def content_targets(value, fmt=None):
    from models import CONTENT_TARGETS, PLATFORM_FORMATS

    targets = []
    for raw in _skills(value):
        if raw in _OLD_PLATFORMS:
            raw = _OLD_PLATFORMS[raw]
        elif ":" not in raw and raw in PLATFORM_FORMATS:
            formats = PLATFORM_FORMATS[raw]
            raw = f"{raw}:{fmt if fmt in formats else formats[0]}"
        if raw in CONTENT_TARGETS and raw not in targets:
            targets.append(raw)
    return targets


def target_platforms(targets):
    seen = []
    for target in targets:
        platform = target.split(":", 1)[0]
        if platform not in seen:
            seen.append(platform)
    return seen


def _check_targets(value):
    from models import CONTENT_TARGETS

    if value is None:
        return value
    bad = [t for t in value if t not in CONTENT_TARGETS]
    if bad:
        raise ValueError(f"Unknown place to post: {', '.join(bad)}")
    return list(dict.fromkeys(value))


class ContentBrief(BaseModel):
    """The reel badge on an order."""

    model_config = ConfigDict(from_attributes=True)

    id: int
    title: str
    status: str
    format: str
    targets: List[str] = []  # e.g. "instagram:reel"
    platforms: List[str] = []  # just the apps, from the targets
    scheduled_for: Optional[datetime] = None
    posted_url: Optional[str] = None

    @model_validator(mode="before")
    @classmethod
    def from_row(cls, data):
        if hasattr(data, "platforms") and not isinstance(data, dict):
            targets = content_targets(data.platforms, data.format)
            return {
                "id": data.id,
                "title": data.title,
                "status": data.status,
                "format": targets[0].split(":", 1)[1] if targets else data.format,
                "targets": targets,
                "platforms": target_platforms(targets),
                "scheduled_for": data.scheduled_for,
                "posted_url": data.posted_url,
            }
        return data


class ContentOrder(BaseModel):
    id: int
    order_number: Optional[str] = None
    customer_name: Optional[str] = None
    what_to_design: Optional[str] = None
    status: str
    progress: int
    current_step: Optional[str] = None
    ok_to_post: bool
    deliver_date: Optional[date] = None
    photos: List[PhotoOut] = []


class ContentOut(ContentBrief):
    brief: Optional[str] = None
    order_id: Optional[int] = None
    order: Optional[ContentOrder] = None
    person: Optional[EmployeeBrief] = None
    creator: Optional[EmployeeBrief] = None
    posted_at: Optional[datetime] = None
    created_at: Optional[datetime] = None


class ContentCreate(BaseModel):
    title: str = Field(min_length=1)
    brief: Optional[str] = None
    targets: List[str] = []
    order_id: Optional[int] = None
    assigned_to: Optional[int] = None
    scheduled_for: Optional[datetime] = None

    _targets_ok = field_validator("targets")(_check_targets)


class ContentUpdate(BaseModel):
    title: Optional[str] = None
    brief: Optional[str] = None
    targets: Optional[List[str]] = None
    order_id: Optional[int] = None
    assigned_to: Optional[int] = None
    scheduled_for: Optional[datetime] = None
    status: Optional[ContentStage] = None
    posted_url: Optional[str] = None

    _targets_ok = field_validator("targets")(_check_targets)


OrderResponse.model_rebuild()
