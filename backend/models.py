import json

from sqlalchemy import (
    Boolean,
    Column,
    Date,
    DateTime,
    ForeignKey,
    Integer,
    String,
    Text,
)
from sqlalchemy.orm import relationship
from sqlalchemy.sql import func

from database import Base
import photos as photo_service


class Customer(Base):
    __tablename__ = "customers"

    id = Column(Integer, primary_key=True, index=True)
    name = Column(String, nullable=False)
    phone = Column(String, unique=True, nullable=True)
    notes = Column(Text, nullable=True)  # measurements, preferences
    created_at = Column(DateTime(timezone=True), server_default=func.now())

    orders = relationship("Order", back_populates="customer")
    bills = relationship("Bill", back_populates="customer")
    advances = relationship("Advance", back_populates="customer", order_by="Advance.id")
    measurements = relationship(
        "CustomerMeasurement",
        back_populates="customer",
        cascade="all, delete-orphan",
        order_by="[CustomerMeasurement.taken_on.desc(), CustomerMeasurement.id.desc()]",
    )


class Bill(Base):
    """Groups one or more of a customer's suits into a single final bill."""

    __tablename__ = "bills"

    id = Column(Integer, primary_key=True, index=True)
    bill_number = Column(String, unique=True, nullable=False)  # B-2611-004
    customer_id = Column(Integer, ForeignKey("customers.id"), nullable=False)
    discount = Column(Integer, nullable=False, default=0)
    status = Column(String, nullable=False, default="draft")  # draft | sent | paid
    issued_on = Column(Date, nullable=False)
    paid_on = Column(Date, nullable=True)
    created_by = Column(Integer, nullable=True)  # employee id (Phase 2)
    created_at = Column(DateTime(timezone=True), server_default=func.now())

    customer = relationship("Customer", back_populates="bills")
    orders = relationship("Order", back_populates="bill")


class Order(Base):
    __tablename__ = "orders"

    id = Column(Integer, primary_key=True, index=True)
    filename = Column(String, nullable=True)
    # Unique once migration 0008 has run (after duplicates are cleaned up).
    order_number = Column(String, index=True, unique=True, nullable=True)
    customer_id = Column(Integer, ForeignKey("customers.id"), nullable=True, index=True)
    # Name / phone exactly as written on the order form.
    customer_name = Column(String, nullable=True)
    additional_info = Column(String, nullable=True)
    contact_number = Column(String, nullable=True)
    order_date = Column(Date, nullable=True)
    deliver_date = Column(Date, nullable=True)
    what_to_design = Column(Text, nullable=True)

    # Payment step 1: advance when the order is taken. A copy of this suit's
    # part of its advances: only advances.py writes these two.
    advance_amount = Column(Integer, nullable=True)
    advance_date = Column(Date, nullable=True)
    # The rough total written on the order form (the real total is set on the bill)
    estimated_total = Column(Integer, nullable=True)
    # Payment step 2: final bill
    final_total = Column(Integer, nullable=True)
    billed_date = Column(Date, nullable=True)
    bill_id = Column(Integer, ForeignKey("bills.id"), nullable=True, index=True)
    # Payment step 3: the rest of the money
    final_payment_amount = Column(Integer, nullable=True)
    final_payment_date = Column(Date, nullable=True)

    # Work stage (see STAGES below) and the fitting / trial date
    # received | in_work | ready | delivered | cancelled
    status = Column(String, nullable=False, default="received")
    # False for old orders whose delivery date had passed: the app asks
    # "was this delivered?" instead of guessing.
    status_confirmed = Column(Boolean, nullable=False, default=True)
    trial_date = Column(Date, nullable=True)
    delivered_at = Column(DateTime(timezone=True), nullable=True)
    # The customer is happy for this outfit to be shown on social media.
    ok_to_post = Column(Boolean, nullable=False, default=False)

    needs_review = Column(Boolean, default=False)
    # Things the clean-up could not fix automatically (e.g. an unreadable date).
    import_notes = Column(Text, nullable=True)
    created_at = Column(DateTime(timezone=True), server_default=func.now())

    customer = relationship("Customer", back_populates="orders")
    bill = relationship("Bill", back_populates="orders")
    content = relationship("ContentItem", back_populates="order", order_by="ContentItem.id")
    tasks = relationship(
        "OrderTask",
        back_populates="order",
        cascade="all, delete-orphan",
        order_by="[OrderTask.position, OrderTask.id]",
    )

    # Loaded together with the order everywhere (lists, work, bills, calendar).
    photos = relationship(
        "OrderPhoto",
        back_populates="order",
        cascade="all, delete-orphan",
        order_by="OrderPhoto.id",
        lazy="selectin",
    )

    # The parts of this order (suit, salwar, dupatta…), each with its measurements.
    items = relationship(
        "OrderItem",
        back_populates="order",
        cascade="all, delete-orphan",
        order_by="[OrderItem.position, OrderItem.id]",
        lazy="selectin",
    )

    # Advances this suit is part of (see advances.py). An advance can be for several suits.
    advance_links = relationship(
        "AdvanceOrder",
        back_populates="order",
        order_by="AdvanceOrder.advance_id",
        passive_deletes=True,
        lazy="selectin",
    )

    @property
    def advances(self):
        """Every advance for this suit: the whole amount, the part counted here,
        and all the suits it is for."""
        return [link.advance.summary(link.amount) for link in self.advance_links]

    @property
    def cover_photo(self):
        """The one photo to show when there's room for only one."""
        for kind in photo_service.COVER_ORDER:
            for photo in self.photos:
                if photo.kind == kind:
                    return photo
        return None

    @property
    def progress(self):
        """0-100: share of the steps that are done."""
        if self.status in ("ready", "delivered"):
            return 100
        if self.tasks:
            done = sum(1 for task in self.tasks if task.status == "done")
            return round(done * 100 / len(self.tasks))
        return STAGE_PROGRESS.get(self.status, 0)

    @property
    def current_step(self):
        """The first step of this order's plan that isn't done yet."""
        for task in self.tasks:
            if task.status != "done":
                return task.task
        return None

    # ---- Worked-out values (never typed in) ----
    @property
    def bill_number(self):
        return self.bill.bill_number if self.bill else None

    @property
    def bill_status(self):
        return self.bill.status if self.bill else None

    @property
    def received(self):
        return (self.advance_amount or 0) + (self.final_payment_amount or 0)

    @property
    def balance(self):
        """Still to collect. Only known once the final total is set on a bill."""
        if self.final_total is None:
            return None
        if self.payment_state == "paid":
            return 0
        if self.bill:
            return split_due(self.bill).get(self.id, 0)
        return max(0, self.final_total - self.received)

    @property
    def bill_discount_share(self):
        """This suit's part of the bill's discount (split by price)."""
        if not self.bill or not self.bill.discount or self.final_total is None:
            return 0
        shares = split_discount(self.bill)
        return shares.get(self.id, 0)

    @property
    def payment_state(self):
        if self.final_payment_date or (self.bill and self.bill.status == "paid"):
            return "paid"
        if self.final_total is not None:
            return "billed"
        if self.advance_amount:
            return "advance"
        return "none"


def split_discount(bill):
    """Splits a bill's discount across its suits in proportion to their price.
    Any rounding leftover goes to the last suit, so the parts always add up."""
    orders = sorted(bill.orders, key=lambda o: o.id)
    total = sum(o.final_total or 0 for o in orders)
    discount = min(bill.discount or 0, total)
    shares, given = {}, 0
    for index, order in enumerate(orders):
        if index == len(orders) - 1:
            share = discount - given
        else:
            share = (discount * (order.final_total or 0)) // total if total else 0
        shares[order.id] = share
        given += share
    return shares


def split_due(bill):
    """What is still to pay on a bill, divided over its suits. If one suit's
    advance is more than its price, the rest lowers the others, so the parts
    always add up to the bill's amount due."""
    discounts = split_discount(bill)
    orders = sorted(bill.orders, key=lambda o: o.id)
    owed = {o.id: (o.final_total or 0) - discounts.get(o.id, 0) - (o.advance_amount or 0) for o in orders}
    spare = -sum(amount for amount in owed.values() if amount < 0)
    due = {}
    for order in orders:
        amount = max(0, owed[order.id])
        used = min(spare, amount)
        spare -= used
        due[order.id] = amount - used
    return due


class Advance(Base):
    """Money received before the bill, for one suit or several (see advances.py)."""

    __tablename__ = "advances"

    id = Column(Integer, primary_key=True, index=True)
    customer_id = Column(Integer, ForeignKey("customers.id"), nullable=True, index=True)
    amount = Column(Integer, nullable=False)
    received_on = Column(Date, nullable=True)
    method = Column(String, nullable=True)  # cash | upi | other
    note = Column(Text, nullable=True)
    created_by = Column(Integer, ForeignKey("employees.id"), nullable=True)
    created_at = Column(DateTime(timezone=True), server_default=func.now())

    customer = relationship("Customer", back_populates="advances")
    links = relationship(
        "AdvanceOrder",
        back_populates="advance",
        cascade="all, delete-orphan",
        order_by="AdvanceOrder.order_id",
        lazy="selectin",
    )

    def summary(self, used=None):
        return {
            "id": self.id,
            "amount": self.amount,
            "used": self.amount if used is None else used,
            "received_on": self.received_on,
            "method": self.method,
            "note": self.note,
            "orders": [
                {"id": link.order_id, "order_number": link.order.order_number, "used": link.amount}
                for link in self.links
            ],
        }


class AdvanceOrder(Base):
    """A suit an advance is for, and how much of the advance counts on it."""

    __tablename__ = "advance_orders"

    advance_id = Column(Integer, ForeignKey("advances.id", ondelete="CASCADE"), primary_key=True)
    order_id = Column(Integer, ForeignKey("orders.id", ondelete="CASCADE"), primary_key=True, index=True)
    amount = Column(Integer, nullable=False, default=0)

    advance = relationship("Advance", back_populates="links", lazy="joined")
    order = relationship("Order", back_populates="advance_links")


class AppSetting(Base):
    """Simple key/value settings, e.g. the boutique's UPI ID for bills."""

    __tablename__ = "app_settings"

    key = Column(String, primary_key=True)
    value = Column(Text, nullable=True)


# ---------------------------------------------------------------- Team

ROLES = ("owner", "uploader", "manager", "worker", "social_media")

# Employee colours: earthy and easy to tell apart, and never the status colours
# (sage = ready, mustard = needs review, rust = late). Always shown with the
# person's initials or name, so colour is never the only signal.
EMPLOYEE_COLORS = (
    "#3f7a78",  # teal
    "#4f6f8c",  # slate blue
    "#7a5675",  # plum
    "#2e5e52",  # pine
    "#a0616a",  # dusty rose
    "#6b5040",  # walnut
    "#5e8c86",  # sea glass
    "#8c6a7e",  # mauve
    "#3b5b7a",  # denim
    "#5a5f66",  # graphite
)


def default_color(employee_id):
    return EMPLOYEE_COLORS[(employee_id - 1) % len(EMPLOYEE_COLORS)]


class Employee(Base):
    __tablename__ = "employees"

    id = Column(Integer, primary_key=True, index=True)
    employee_code = Column(String, unique=True, nullable=True)  # FA-001
    name = Column(String, nullable=False)
    phone = Column(String, unique=True, nullable=True)
    role = Column(String, nullable=False, default="worker")
    # What they are good at (several allowed): see SPECIALITIES below. JSON list.
    skills = Column(Text, nullable=True)
    color = Column(String, nullable=True)
    pin_hash = Column(String, nullable=True)
    active = Column(Boolean, nullable=False, default=True)
    # Increase to log this person out everywhere (old tokens stop working).
    token_version = Column(Integer, nullable=False, default=0)
    failed_attempts = Column(Integer, nullable=False, default=0)
    locked_until = Column(DateTime(timezone=True), nullable=True)
    last_login_at = Column(DateTime(timezone=True), nullable=True)
    created_at = Column(DateTime(timezone=True), server_default=func.now())


class ActivityLog(Base):
    __tablename__ = "activity_log"

    id = Column(Integer, primary_key=True, index=True)
    actor_id = Column(Integer, ForeignKey("employees.id"), nullable=True, index=True)
    entity = Column(String, nullable=False)  # order | customer | bill | employee | settings | backup | login
    entity_id = Column(Integer, nullable=True, index=True)
    action = Column(String, nullable=False)  # created | updated | deleted | merged | paid | …
    label = Column(String, nullable=True)  # e.g. "#261023 Simran" - kept even if the thing is deleted
    details = Column(Text, nullable=True)  # JSON: {"changes": {"field": [old, new]}, ...}
    created_at = Column(DateTime(timezone=True), server_default=func.now(), index=True)

    actor = relationship("Employee")



# ---------------------------------------------------------------- Work

# Every suit has its own plan of steps (tasks, in order). The order itself
# only tracks where it is overall.
STAGES = ("received", "in_work", "ready", "delivered", "cancelled")
STAGE_PROGRESS = {"received": 0, "in_work": 50, "ready": 100, "delivered": 100, "cancelled": 0}

# The boutique's specialities; also the kinds of steps in a plan.
SPECIALITIES = (
    "materials",    # collects materials
    "cutting",
    "machine",      # machine work
    "handwork",
    "stitching",
    "final_check",  # final touch / final check / delivery
    "social_media",
)
TASK_TYPES = SPECIALITIES + ("other",)
TASK_STATUSES = ("assigned", "in_progress", "done")


class OrderTask(Base):
    """A piece of work on an order, given to one employee."""

    __tablename__ = "order_tasks"

    id = Column(Integer, primary_key=True, index=True)
    order_id = Column(Integer, ForeignKey("orders.id", ondelete="CASCADE"), nullable=False, index=True)
    # Empty until the owner chooses who does this step.
    employee_id = Column(Integer, ForeignKey("employees.id"), nullable=True, index=True)
    position = Column(Integer, nullable=False, default=0)  # order of the steps in the plan
    task = Column(String, nullable=False)  # see TASK_TYPES
    note = Column(Text, nullable=True)
    status = Column(String, nullable=False, default="assigned")  # assigned | in_progress | done
    due_date = Column(Date, nullable=True)
    # When an unfinished step is moved to the next day, the first date is kept here.
    original_due_date = Column(Date, nullable=True)
    assigned_by = Column(Integer, ForeignKey("employees.id"), nullable=True)
    # Which part of the order this step is for (e.g. stitching the salwar); empty = the whole order.
    order_item_id = Column(Integer, ForeignKey("order_items.id", ondelete="SET NULL"), nullable=True, index=True)
    started_at = Column(DateTime(timezone=True), nullable=True)
    completed_at = Column(DateTime(timezone=True), nullable=True)
    created_at = Column(DateTime(timezone=True), server_default=func.now())

    order = relationship("Order", back_populates="tasks")
    employee = relationship("Employee", foreign_keys=[employee_id])



# ---------------------------------------------------------------- Social media

# What can be posted where. A content item lists its "targets", e.g.
# ["instagram:reel", "youtube:short"] - one video, several places.
PLATFORM_FORMATS = {
    "instagram": ("post", "story", "reel", "trial_reel"),
    "facebook": ("post", "story", "reel", "video"),
    "youtube": ("short", "video"),
    "whatsapp": ("broadcast", "status"),
    "pinterest": ("pin", "video_pin"),
}
PLATFORMS = tuple(PLATFORM_FORMATS)
CONTENT_TARGETS = tuple(f"{p}:{f}" for p, formats in PLATFORM_FORMATS.items() for f in formats)
CONTENT_STAGES = ("idea", "planned", "shooting", "editing", "ready_to_post", "posted")


class ContentItem(Base):
    """A reel / post / story on the social media plan."""

    __tablename__ = "content_items"

    id = Column(Integer, primary_key=True, index=True)
    title = Column(String, nullable=False)
    brief = Column(Text, nullable=True)  # what to shoot, caption idea
    platforms = Column(Text, nullable=True)  # JSON list of targets, see CONTENT_TARGETS
    format = Column(String, nullable=False, default="reel")  # the first target's format
    order_id = Column(Integer, ForeignKey("orders.id", ondelete="SET NULL"), nullable=True, index=True)
    assigned_to = Column(Integer, ForeignKey("employees.id"), nullable=True)
    # Boutique (India) local time, e.g. 2026-11-20 18:00
    scheduled_for = Column(DateTime, nullable=True)
    status = Column(String, nullable=False, default="idea")
    posted_url = Column(String, nullable=True)
    posted_at = Column(DateTime(timezone=True), nullable=True)
    created_by = Column(Integer, ForeignKey("employees.id"), nullable=True)
    created_at = Column(DateTime(timezone=True), server_default=func.now())

    order = relationship("Order", back_populates="content")
    person = relationship("Employee", foreign_keys=[assigned_to])
    creator = relationship("Employee", foreign_keys=[created_by])


# ---------------------------------------------------------------- Photos

class OrderPhoto(Base):
    """A picture on an order (fabric, design reference, finished piece).
    The picture itself lives on Cloudinary; only its id is kept here."""

    __tablename__ = "order_photos"

    id = Column(Integer, primary_key=True, index=True)
    order_id = Column(Integer, ForeignKey("orders.id", ondelete="CASCADE"), nullable=False, index=True)
    kind = Column(String, nullable=False, default="fabric")  # see photos.PHOTO_KINDS
    note = Column(String, nullable=True)
    public_id = Column(String, nullable=False, unique=True)  # Cloudinary id
    version = Column(Integer, nullable=False)
    width = Column(Integer, nullable=True)
    height = Column(Integer, nullable=True)
    bytes = Column(Integer, nullable=True)
    uploaded_by = Column(Integer, ForeignKey("employees.id"), nullable=True)
    created_at = Column(DateTime(timezone=True), server_default=func.now())

    order = relationship("Order", back_populates="photos")
    uploader = relationship("Employee")

    @property
    def url(self):
        return photo_service.url(self.public_id, self.version, photo_service.FULL)

    @property
    def thumb_url(self):
        return photo_service.url(self.public_id, self.version, photo_service.THUMB)

    @property
    def bill_url(self):
        return photo_service.url(self.public_id, self.version, photo_service.BILL)


# ---------------------------------------------------------------- Parts and measurements

def _json(text, default):
    try:
        return json.loads(text) if text else default
    except ValueError:
        return default


def _unpack(text, unit):
    import parts  # here: parts.py imports models lazily too

    return parts.unpack(_json(text, {}), unit or "in")


class OrderItem(Base):
    """One part of an order (suit, farshi salwar, lehenga…) with its own
    measurements. The order keeps this copy even if the customer is measured
    again later."""

    __tablename__ = "order_items"

    id = Column(Integer, primary_key=True, index=True)
    order_id = Column(Integer, ForeignKey("orders.id", ondelete="CASCADE"), nullable=False, index=True)
    part = Column(String, nullable=False)  # see parts.py, e.g. "farshi_salwar"
    position = Column(Integer, nullable=False, default=0)
    unit = Column(String, nullable=False, default="in")  # in | cm
    values_json = Column("measurements", Text, nullable=True)  # {"length": "40", ...}
    extras_json = Column("extra_measurements", Text, nullable=True)  # [{"label": ..., "value": ...}]
    note = Column(Text, nullable=True)
    # Which saved measurement set it was filled from (if any), to show "from 12 Oct".
    from_measurement_id = Column(Integer, ForeignKey("customer_measurements.id", ondelete="SET NULL"), nullable=True)
    updated_by = Column(Integer, ForeignKey("employees.id"), nullable=True)
    created_at = Column(DateTime(timezone=True), server_default=func.now())
    updated_at = Column(DateTime(timezone=True), server_default=func.now(), onupdate=func.now())

    order = relationship("Order", back_populates="items")
    from_measurement = relationship("CustomerMeasurement", foreign_keys=[from_measurement_id])

    # Every measurement has its own unit (inch or cm). Older sets had one
    # unit for all, in the `unit` column; that is used where none is stored.
    @property
    def values(self):
        return _unpack(self.values_json, self.unit)[0]

    @property
    def units(self):
        return _unpack(self.values_json, self.unit)[1]

    @property
    def extras(self):
        return [{**extra, "unit": extra.get("unit") or self.unit or "in"} for extra in _json(self.extras_json, [])]

    @property
    def measured_on(self):
        return self.from_measurement.taken_on if self.from_measurement else None


class CustomerMeasurement(Base):
    """A customer's measurements for one kind of part, as taken on a day.
    The newest one per part fills in the next order's card for that part."""

    __tablename__ = "customer_measurements"

    id = Column(Integer, primary_key=True, index=True)
    customer_id = Column(Integer, ForeignKey("customers.id", ondelete="CASCADE"), nullable=False, index=True)
    part = Column(String, nullable=False)
    unit = Column(String, nullable=False, default="in")
    values_json = Column("measurements", Text, nullable=True)
    extras_json = Column("extra_measurements", Text, nullable=True)
    note = Column(Text, nullable=True)
    taken_on = Column(Date, nullable=False)
    taken_by = Column(Integer, ForeignKey("employees.id"), nullable=True)
    # The order it was taken for (if any) - kept even if that order is deleted.
    order_id = Column(Integer, ForeignKey("orders.id", ondelete="SET NULL"), nullable=True)
    order_number = Column(String, nullable=True)
    created_at = Column(DateTime(timezone=True), server_default=func.now())

    customer = relationship("Customer", back_populates="measurements")
    taker = relationship("Employee")

    # Every measurement has its own unit (inch or cm). Older sets had one
    # unit for all, in the `unit` column; that is used where none is stored.
    @property
    def values(self):
        return _unpack(self.values_json, self.unit)[0]

    @property
    def units(self):
        return _unpack(self.values_json, self.unit)[1]

    @property
    def extras(self):
        return [{**extra, "unit": extra.get("unit") or self.unit or "in"} for extra in _json(self.extras_json, [])]

    @property
    def taken_by_name(self):
        return self.taker.name if self.taker else None
