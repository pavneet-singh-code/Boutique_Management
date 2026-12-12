"""Dress parts on orders, customers' measurements per part, steps per part.

- order_items: the parts of an order (suit, salwar, lehenga…), each with its
  own measurements (kept with the order).
- customer_measurements: every measurement set taken for a customer, per kind
  of part; the newest one fills in the next order's card.
- order_tasks.order_item_id: which part a step is for (optional).
- The new "manager" role needs no change (roles are plain text).

This runs before 0008 (unique order numbers), which still waits until the
duplicates are fixed: run `alembic upgrade 0009` now, `alembic upgrade head`
once the Order number check says "All clear". Safe to run more than once.

Revision ID: 0009
Revises: 0007
Create Date: 2026-12-12
"""
from alembic import op
import sqlalchemy as sa

revision = "0009"
down_revision = "0007"
branch_labels = None
depends_on = None


def _tables():
    return set(sa.inspect(op.get_bind()).get_table_names())


def upgrade():
    tables = _tables()
    if "customer_measurements" not in tables:
        op.create_table(
            "customer_measurements",
            sa.Column("id", sa.Integer(), primary_key=True),
            sa.Column("customer_id", sa.Integer(), sa.ForeignKey("customers.id", ondelete="CASCADE"), nullable=False),
            sa.Column("part", sa.String(), nullable=False),
            sa.Column("unit", sa.String(), nullable=False, server_default="in"),
            sa.Column("measurements", sa.Text(), nullable=True),
            sa.Column("extra_measurements", sa.Text(), nullable=True),
            sa.Column("note", sa.Text(), nullable=True),
            sa.Column("taken_on", sa.Date(), nullable=False),
            sa.Column("taken_by", sa.Integer(), sa.ForeignKey("employees.id"), nullable=True),
            sa.Column("order_id", sa.Integer(), sa.ForeignKey("orders.id", ondelete="SET NULL"), nullable=True),
            sa.Column("order_number", sa.String(), nullable=True),
            sa.Column("created_at", sa.DateTime(timezone=True), server_default=sa.func.now()),
        )
        op.create_index("ix_customer_measurements_id", "customer_measurements", ["id"])
        op.create_index("ix_customer_measurements_customer_id", "customer_measurements", ["customer_id"])

    if "order_items" not in tables:
        op.create_table(
            "order_items",
            sa.Column("id", sa.Integer(), primary_key=True),
            sa.Column("order_id", sa.Integer(), sa.ForeignKey("orders.id", ondelete="CASCADE"), nullable=False),
            sa.Column("part", sa.String(), nullable=False),
            sa.Column("position", sa.Integer(), nullable=False, server_default="0"),
            sa.Column("unit", sa.String(), nullable=False, server_default="in"),
            sa.Column("measurements", sa.Text(), nullable=True),
            sa.Column("extra_measurements", sa.Text(), nullable=True),
            sa.Column("note", sa.Text(), nullable=True),
            sa.Column(
                "from_measurement_id", sa.Integer(),
                sa.ForeignKey("customer_measurements.id", ondelete="SET NULL"), nullable=True,
            ),
            sa.Column("updated_by", sa.Integer(), sa.ForeignKey("employees.id"), nullable=True),
            sa.Column("created_at", sa.DateTime(timezone=True), server_default=sa.func.now()),
            sa.Column("updated_at", sa.DateTime(timezone=True), server_default=sa.func.now()),
        )
        op.create_index("ix_order_items_id", "order_items", ["id"])
        op.create_index("ix_order_items_order_id", "order_items", ["order_id"])

    columns = {c["name"] for c in sa.inspect(op.get_bind()).get_columns("order_tasks")}
    if "order_item_id" not in columns:
        with op.batch_alter_table("order_tasks") as batch:
            batch.add_column(sa.Column("order_item_id", sa.Integer(), nullable=True))
            batch.create_foreign_key(
                "fk_order_tasks_order_item_id", "order_items", ["order_item_id"], ["id"], ondelete="SET NULL"
            )
            batch.create_index("ix_order_tasks_order_item_id", ["order_item_id"])


def downgrade():
    with op.batch_alter_table("order_tasks") as batch:
        batch.drop_index("ix_order_tasks_order_item_id")
        batch.drop_constraint("fk_order_tasks_order_item_id", type_="foreignkey")
        batch.drop_column("order_item_id")
    op.drop_table("order_items")
    op.drop_table("customer_measurements")
