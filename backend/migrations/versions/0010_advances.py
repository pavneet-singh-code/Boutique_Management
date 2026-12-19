"""Advances as their own records, each for one or several suits.

- advances: one row per payment received before the bill.
- advance_orders: the suits it is for, and how much of it counts on each.
Every advance already on an order becomes one advance for that suit, so all
amounts stay the same. orders.advance_amount / advance_date stay (a copy).

Runs before 0008 (unique order numbers), which still waits for the clean-up:
run `alembic upgrade 0010` now. Safe to run more than once.

Revision ID: 0010
Revises: 0009
Create Date: 2026-12-19
"""
from alembic import op
import sqlalchemy as sa

revision = "0010"
down_revision = "0009"
branch_labels = None
depends_on = None


def upgrade():
    bind = op.get_bind()
    if "advances" not in sa.inspect(bind).get_table_names():
        op.create_table(
            "advances",
            sa.Column("id", sa.Integer(), primary_key=True),
            sa.Column("customer_id", sa.Integer(), sa.ForeignKey("customers.id"), nullable=True),
            sa.Column("amount", sa.Integer(), nullable=False),
            sa.Column("received_on", sa.Date(), nullable=True),
            sa.Column("method", sa.String(), nullable=True),
            sa.Column("note", sa.Text(), nullable=True),
            sa.Column("created_by", sa.Integer(), sa.ForeignKey("employees.id"), nullable=True),
            sa.Column("created_at", sa.DateTime(timezone=True), server_default=sa.func.now()),
        )
        op.create_index("ix_advances_id", "advances", ["id"])
        op.create_index("ix_advances_customer_id", "advances", ["customer_id"])
    if "advance_orders" not in sa.inspect(bind).get_table_names():
        op.create_table(
            "advance_orders",
            sa.Column("advance_id", sa.Integer(), sa.ForeignKey("advances.id", ondelete="CASCADE"), primary_key=True),
            sa.Column("order_id", sa.Integer(), sa.ForeignKey("orders.id", ondelete="CASCADE"), primary_key=True),
            sa.Column("amount", sa.Integer(), nullable=False, server_default="0"),
        )
        op.create_index("ix_advance_orders_order_id", "advance_orders", ["order_id"])

    meta = sa.MetaData()
    advances = sa.Table("advances", meta, autoload_with=bind)
    links = sa.Table("advance_orders", meta, autoload_with=bind)
    orders = sa.Table("orders", meta, autoload_with=bind)
    rows = bind.execute(
        sa.select(orders.c.id, orders.c.customer_id, orders.c.advance_amount, orders.c.advance_date)
        .where(orders.c.advance_amount > 0, orders.c.id.notin_(sa.select(links.c.order_id)))
        .order_by(orders.c.id)
    ).all()
    for order_id, customer_id, amount, day in rows:
        advance_id = bind.execute(
            advances.insert().values(customer_id=customer_id, amount=amount, received_on=day)
        ).inserted_primary_key[0]
        bind.execute(links.insert().values(advance_id=advance_id, order_id=order_id, amount=amount))


def downgrade():
    op.drop_table("advance_orders")
    op.drop_table("advances")
