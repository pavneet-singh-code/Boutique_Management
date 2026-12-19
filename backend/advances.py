"""Advances: money received before the bill, for one suit or for several.

An advance is one record (amount, date) linked to the suits it is for. Each
link also keeps how much of it is counted on that suit, and those parts
always add up to the advance - so every rupee is counted exactly once in
balances, bills and reports. `orders.advance_amount` / `advance_date` are a
copy of those parts, kept up to date here and never written elsewhere.

How a shared advance is divided (worked out again whenever a suit, price,
bill or advance changes):
1. What was used on suits that are already paid stays there.
2. Unpaid bills, oldest first, take what they need.
3. The rest waits on the suits that aren't billed yet.
If nothing is left to pay, the rest stays as "extra paid".
"""

from sqlalchemy.orm import Session

import models
import services


def is_shared(order):
    """More than a single advance of its own: can't be edited as one amount."""
    links = order.advance_links
    return len(links) > 1 or any(len(link.advance.links) > 1 for link in links)


def _sync_order(order):
    links = order.advance_links
    order.advance_amount = sum(link.amount for link in links) or None
    dates = [link.advance.received_on for link in links if link.amount and link.advance.received_on]
    order.advance_date = min(dates) if dates else None


def _split(amount, weights):
    """Splits whole rupees by weight; the last one takes the rounding."""
    total, parts, given = sum(weights), [], 0
    for index, weight in enumerate(weights):
        part = amount - given if index == len(weights) - 1 else amount * weight // total
        parts.append(part)
        given += part
    return parts


def rebalance(db: Session, orders):
    """Divides the advances of these orders (and everything they share with) again."""
    db.flush()
    customer_ids = {o.customer_id for o in orders if o.customer_id}
    group = {o.id: o for o in orders}
    if customer_ids:
        for order in db.query(models.Order).filter(models.Order.customer_id.in_(customer_ids)):
            group[order.id] = order
    for order in group.values():
        db.expire(order, ["advance_links", "bill"])
    bill_ids = {o.bill_id for o in group.values() if o.bill_id}
    bills = [db.get(models.Bill, bill_id) for bill_id in sorted(bill_ids)]
    for bill in bills:
        db.expire(bill, ["orders"])
    bills.sort(key=lambda b: (b.issued_on, b.id))

    by_id = {}
    for order in group.values():
        for link in order.advance_links:
            by_id[link.advance_id] = link.advance
    # Advances that can only go to billed suits first (one waiting suit could
    # still take the others), then those for one suit, then by date.
    found = sorted(by_id.values(), key=lambda a: (
        any(not link.order.bill_id for link in a.links), len(a.links) > 1, str(a.received_on or ""), a.id,
    ))

    paid = {o.id for o in group.values() if o.payment_state == "paid"}
    # Money above the price on paid bills / suits may move on to an open suit.
    extra = {key: services.extra_paid(suits) for key, suits in _payment_groups(group.values()) if key[2]}

    budget = {}
    for advance in found:
        is_open = any(link.order_id not in paid for link in advance.links)
        kept = 0
        for link in advance.links:
            if link.order_id not in paid:
                link.amount = 0
                continue
            key = _group_key(link.order)
            release = min(link.amount, extra.get(key, 0)) if is_open else 0
            if release:
                extra[key] -= release
                link.amount -= release
            kept += link.amount
        budget[advance.id] = advance.amount - kept

    for advance in found:
        left = budget[advance.id]
        if left < 0:
            services.conflict("advance_used", "Part of this advance is already used on a paid suit.")
        open_links = [link for link in advance.links if link.order_id not in paid]
        for bill in bills:
            links = [link for link in open_links if link.order.bill_id == bill.id]
            if not links:
                continue
            used = sum(link.amount for o in bill.orders for link in o.advance_links)
            price = sum(o.final_total or 0 for o in bill.orders)
            take = min(left, max(0, price - min(bill.discount or 0, price) - used))
            left -= take
            for link in links:  # each suit up to its own price, the rest on the last
                own = sum(other.amount for other in link.order.advance_links)
                part = min(take, max(0, (link.order.final_total or 0) - own))
                link.amount += part
                take -= part
            links[-1].amount += take
        waiting = [link for link in open_links if not link.order.bill_id]
        waiting = [link for link in waiting if link.order.status != "cancelled"] or waiting
        if waiting:
            weights = [max(link.order.estimated_total or 0, 0) for link in waiting]
            if not all(weights):
                weights = [1] * len(waiting)
            for link, part in zip(waiting, _split(left, weights)):
                link.amount += part
        elif left:
            (open_links or advance.links)[-1].amount += left

    for order in group.values():
        _sync_order(order)
    db.flush()


def _group_key(order):
    is_paid = order.payment_state == "paid"
    return ("bill", order.bill_id, is_paid) if order.bill_id else ("order", order.id, is_paid)


def _payment_groups(orders):
    """Suits that are paid together: those on one bill, or a suit on its own."""
    groups = {}
    for order in orders:
        if order.final_total is not None:
            groups.setdefault(_group_key(order), []).append(order)
    return groups.items()


def customer_extra(customer):
    """Money received above the price of what was billed."""
    return sum(services.extra_paid(suits) for _key, suits in _payment_groups(customer.orders))


# ---------------------------------------------------------------- Changing advances

def check_orders(db: Session, order_ids, keep=()):
    """The suits an advance is for: they exist, belong to one customer, and
    aren't paid yet (unless the advance already covers them)."""
    ids = list(dict.fromkeys(order_ids))
    orders = db.query(models.Order).filter(models.Order.id.in_(ids)).order_by(models.Order.id).all()
    if not ids or len(orders) != len(ids):
        services.conflict("advance_orders", "Choose the suits this advance is for.")
    if len({o.customer_id for o in orders}) > 1 or (len(orders) > 1 and not orders[0].customer_id):
        services.conflict("advance_other_customer", "One advance can only be for suits of the same customer.")
    if any(o.payment_state == "paid" and o.id not in keep for o in orders):
        services.conflict("advance_paid_suit", "This suit is already paid, so it can't get an advance.")
    return orders


def create(db: Session, user, orders, amount, received_on=None, method=None, note=None):
    advance = models.Advance(
        customer_id=orders[0].customer_id, amount=amount, received_on=received_on,
        method=method, note=note, created_by=user.id if user else None,
    )
    # Starts on the first suit; rebalance() divides it.
    for index, order in enumerate(orders):
        advance.links.append(models.AdvanceOrder(order_id=order.id, amount=amount if index == 0 else 0))
    db.add(advance)
    rebalance(db, orders)
    return advance


def set_orders(db: Session, advance, orders):
    """Changes which suits an advance is for."""
    wanted = {o.id for o in orders}
    touched = [link.order for link in advance.links] + list(orders)
    for link in list(advance.links):
        if link.order_id not in wanted:
            if link.order.payment_state == "paid" and link.amount:
                services.conflict("advance_used", "Part of this advance is already used on a paid suit.")
            advance.links.remove(link)
    have = {link.order_id for link in advance.links}
    for order in orders:
        if order.id not in have:
            advance.links.append(models.AdvanceOrder(order_id=order.id, amount=0))
    return touched


def check_changeable(advance):
    if all(link.order.payment_state == "paid" for link in advance.links):
        services.conflict("advance_used", "The suits of this advance are already paid.")


def remove(db: Session, advance):
    if any(link.amount and link.order.payment_state == "paid" for link in advance.links):
        services.conflict("advance_used", "Part of this advance is already used on a paid suit.")
    orders = [link.order for link in advance.links]
    db.delete(advance)
    rebalance(db, orders)


def set_single(db: Session, user, order, changes):
    """The advance box on the order form: one advance for this suit only.
    `changes` has advance_amount and / or advance_date."""
    links = order.advance_links
    amount = max(0, changes.get("advance_amount", order.advance_amount) or 0)
    if is_shared(order):
        if amount != (order.advance_amount or 0):
            services.conflict("advance_shared", "This suit's advance is for several suits. Change it on the customer's page.")
        return
    day = changes.get("advance_date", order.advance_date)
    if amount == (order.advance_amount or 0) and day == order.advance_date:
        return
    if order.bill_id and order.payment_state == "paid":
        services.conflict("bill_paid", "This suit's bill is paid. Mark it unpaid first.")
    paid = None
    if order.payment_state == "paid":  # paid without a bill: open it while the advance changes
        paid = (order.final_total, order.final_payment_date)
        services.set_paid_in_full(order, False)
    if not amount:
        if links:
            remove(db, links[0].advance)
    elif links:
        links[0].advance.amount = amount
        links[0].advance.received_on = day
        rebalance(db, [order])
    else:
        create(db, user, [order], amount, day or order.order_date or services.today_ist())
    if paid:
        services.set_paid_in_full(order, True, *paid)


def release_order(db: Session, order):
    """Before an order is deleted: its own advances go with it (as before);
    shared ones stay for the other suits."""
    others = []
    for link in list(order.advance_links):
        advance = link.advance
        if len(advance.links) == 1:
            db.delete(advance)
            continue
        others += [other.order for other in advance.links if other.order_id != order.id]
        advance.links.remove(link)
    db.flush()
    db.expire(order, ["advance_links"])
    return others


def adopt_loose(db: Session):
    """Advances typed in by the older app version after the 0010 upgrade ran
    but before this version was live: turn them into records too."""
    fixed = 0
    for order in db.query(models.Order).filter(models.Order.advance_amount > 0).all():
        links = order.advance_links
        if not links:
            db.add(models.Advance(
                customer_id=order.customer_id, amount=order.advance_amount, received_on=order.advance_date,
                links=[models.AdvanceOrder(order_id=order.id, amount=order.advance_amount)],
            ))
            fixed += 1
    if fixed:
        db.commit()
    return fixed
