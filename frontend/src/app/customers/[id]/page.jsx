"use client";

import { useCallback, useMemo, useState } from "react";
import Link from "next/link";
import { useParams } from "next/navigation";
import {
  ChevronRight,
  Info,
  MessageCircle,
  Phone,
  Plus,
  ReceiptIndianRupee,
  Ruler,
  Shirt,
  TriangleAlert,
} from "lucide-react";
import AppShell, { HeaderIconButton } from "../../../components/AppShell";
import { BillStatus } from "../../../components/Bills";
import { SuitThumb } from "../../../components/OrderRows";
import CustomerPayments from "../../../components/CustomerPayments";
import { CustomerMeasurements } from "../../../components/Parts";
import { StageChip } from "../../../components/Work";
import { Avatar, Card, Chip, EmptyState, ErrorBox, SectionTitle, Spinner, cx } from "../../../components/ui";
import { getCustomer, orderPath } from "../../../lib/api";
import { useI18n } from "../../../lib/i18n";
import {
  clean,
  formatDate,
  formatMoney,
  orderNumberValue,
  phoneForLinks,
} from "../../../lib/orders";
import { useResource } from "../../../lib/useResource";
import { useCan } from "../../../lib/roles";

// Filters on the customer's suits, by work stage.
const FILTERS = {
  all: () => true,
  making: (o) => o.status === "received" || o.status === "in_work",
  ready: (o) => o.status === "ready",
  delivered: (o) => o.status === "delivered",
};

const PAYMENT_TONES = {
  none: "bg-card-2 text-ink-2",
  advance: "bg-warn-soft text-warn-ink",
  billed: "bg-taupe-soft text-taupe-ink",
  paid: "bg-sage-soft text-sage-ink",
};

/** One suit the customer has booked. */
function SuitCard({ order, seeMoney }) {
  const { t, locale } = useI18n();
  const state = order.payment_state || "none";
  return (
    <Link
      href={orderPath(order)}
      className="press flex gap-3 rounded-3xl border border-white bg-card p-3 shadow-sm transition hover:bg-card-2"
    >
      <SuitThumb order={order} size="h-24 w-24" />
      <span className="min-w-0 flex-1">
        <span className="flex flex-wrap items-center gap-1.5">
          <span className="font-display text-lg font-bold leading-none text-ink">
            #{clean(order.order_number) || order.id}
          </span>
          <StageChip status={order.status} step={order.current_step} />
          {order.needs_review && (
            <TriangleAlert size={15} className="text-warn-ink" aria-label={t("review.needs")} />
          )}
        </span>
        <span className="mt-1 line-clamp-2 block text-[15px] leading-snug text-ink">
          {clean(order.what_to_design) || "—"}
        </span>
        <span className="mt-1.5 flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-muted">
          {order.deliver_date && (
            <span>
              {t("orders.delivery")}: <b className="font-semibold text-ink-2">{formatDate(order.deliver_date, locale)}</b>
            </span>
          )}
          {seeMoney && (
            <span className={cx("rounded-full px-2 py-0.5 font-semibold", PAYMENT_TONES[state])}>
              {t(`pay.state.${state}`)}
            </span>
          )}
        </span>
      </span>
    </Link>
  );
}

export default function CustomerPage() {
  const { id } = useParams();
  const { t, locale } = useI18n();
  const loader = useCallback(() => getCustomer(id), [id]);
  const { data: customer, error, reload } = useResource(loader, true, `customer:${id}`);
  const canBill = useCan("makeBills");
  const seeMoney = useCan("money");
  const seeEarnings = useCan("earnings");
  const [filter, setFilter] = useState("all");
  const [view, setView] = useState("stage"); // "stage" | "payment"

  // Newest order number first.
  const suits = useMemo(
    () =>
      [...(customer?.orders || [])].sort(
        (a, b) => orderNumberValue(b) - orderNumberValue(a) || b.id - a.id
      ),
    [customer]
  );
  const counts = useMemo(
    () => Object.fromEntries(Object.entries(FILTERS).map(([key, test]) => [key, suits.filter(test).length])),
    [suits]
  );
  const visible = suits.filter(FILTERS[filter]);

  if (!customer) {
    return (
      <AppShell feature="customers" title={t("customers.title")} back="/customers" hideTabs>
        <ErrorBox error={error} onRetry={reload} className="mt-4" />
        {!error && <Spinner />}
      </AppShell>
    );
  }

  const phone = phoneForLinks(customer.phone);
  const subtitle = seeEarnings
    ? t("customers.orders", { count: customer.order_count, value: formatMoney(customer.total_value, locale) })
    : t("common.orderCount", { count: customer.order_count });
  const newOrderHref = `/orders/new?customer=${encodeURIComponent(customer.name)}&customerId=${customer.id}${
    customer.phone ? `&phone=${encodeURIComponent(customer.phone)}` : ""
  }`;
  const bills = [...(customer.bills || [])].sort((a, b) => b.id - a.id);

  return (
    <AppShell
      feature="customers"
      title={customer.name}
      subtitle={subtitle}
      back="/customers"
      hideTabs
      actions={
        <HeaderIconButton label={t("customers.info")} href={`/customers/${customer.id}/info`}>
          <Info size={20} />
        </HeaderIconButton>
      }
    >
      <div className="mx-auto max-w-4xl space-y-5 pb-28 pt-4 md:pt-0">
        {/* Who they are, how to reach them, and what's still owed */}
        <section className="mx-4 rounded-[2rem] bg-card p-5 shadow-sm ring-1 ring-white md:mx-0">
          <div className="flex items-center gap-4">
            <Avatar name={customer.name} seed={`c${customer.id}`} size={56} />
            <div className="min-w-0 flex-1">
              <h1 className="truncate font-display text-2xl font-bold text-ink">{customer.name}</h1>
              <p className="text-sm text-muted">{customer.phone || t("order.noPhone")}</p>
            </div>
          </div>
          <div className="mt-4 flex flex-wrap gap-2">
            <a
              href={phone ? `tel:+${phone}` : undefined}
              aria-disabled={!phone}
              className={cx(
                "press inline-flex h-10 items-center gap-2 rounded-full bg-card-2 px-4 text-sm font-semibold text-accent-ink",
                !phone && "pointer-events-none opacity-40"
              )}
            >
              <Phone size={17} />
              {t("common.call")}
            </a>
            <a
              href={phone ? `https://wa.me/${phone}` : undefined}
              target="_blank"
              rel="noreferrer"
              aria-disabled={!phone}
              className={cx(
                "press inline-flex h-10 items-center gap-2 rounded-full bg-card-2 px-4 text-sm font-semibold text-accent-ink",
                !phone && "pointer-events-none opacity-40"
              )}
            >
              <MessageCircle size={17} />
              {t("common.whatsapp")}
            </a>
          </div>
          <dl className="mt-4 grid grid-cols-2 gap-2.5 sm:grid-cols-3">
            <div className="rounded-2xl bg-card-2/70 px-3.5 py-3">
              <dt className="text-[11.5px] font-semibold text-muted">{t("customers.suits")}</dt>
              <dd className="font-display text-xl font-bold text-ink">{suits.length}</dd>
            </div>
            {seeMoney && (
              <div className="rounded-2xl bg-card-2/70 px-3.5 py-3">
                <dt className="text-[11.5px] font-semibold text-muted">{t("customers.stillOwed")}</dt>
                <dd className={cx("font-display text-xl font-bold", customer.balance_due > 0 ? "text-danger" : "text-ink")}>
                  {formatMoney(customer.balance_due || 0, locale)}
                </dd>
              </div>
            )}
            {customer.unbilled_count > 0 && seeMoney && (
              <div className="rounded-2xl bg-card-2/70 px-3.5 py-3">
                <dt className="text-[11.5px] font-semibold text-muted">{t("customers.notBilledYet")}</dt>
                <dd className="font-display text-xl font-bold text-ink">{customer.unbilled_count}</dd>
              </div>
            )}
          </dl>
        </section>

        {/* Their suits */}
        <section>
          <SectionTitle
            title={t("customers.theirSuits")}
            action={
              seeMoney && (
                <div className="flex shrink-0 rounded-full bg-card-2 p-1 text-sm font-semibold">
                  {["stage", "payment"].map((key) => (
                    <button
                      key={key}
                      type="button"
                      onClick={() => setView(key)}
                      aria-pressed={view === key}
                      className={cx(
                        "rounded-full px-3.5 py-1.5 transition",
                        view === key ? "bg-card text-ink shadow-sm" : "text-muted"
                      )}
                    >
                      {t(`customers.view.${key}`)}
                    </button>
                  ))}
                </div>
              )
            }
          />
          {view === "payment" && seeMoney ? (
            <CustomerPayments customer={customer} suits={suits} canBill={canBill} onChanged={reload} />
          ) : (
          <>
          <div className="no-scrollbar flex gap-2 overflow-x-auto px-4 pb-3 md:px-0">
            {Object.keys(FILTERS).map((key) => (
              <Chip key={key} active={filter === key} onClick={() => setFilter(key)}>
                {t(`customers.filter.${key}`)} · {counts[key]}
              </Chip>
            ))}
          </div>
          {visible.length === 0 ? (
            <EmptyState icon={Shirt} title={t("customers.noSuits")} />
          ) : (
            <div className="grid gap-3 px-4 md:grid-cols-2 md:px-0">
              {visible.map((order) => (
                <SuitCard key={order.id} order={order} seeMoney={seeMoney} />
              ))}
            </div>
          )}
          </>
          )}
        </section>

        {/* Measurements for each kind of part */}
        <CustomerMeasurements customerId={customer.id} />

        {/* Notes */}
        <Link
          href={`/customers/${customer.id}/info`}
          className="mx-4 flex items-start gap-3 rounded-3xl border border-white bg-card p-4 shadow-sm transition hover:bg-card-2 md:mx-0"
        >
          <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full bg-warn-soft text-warn-ink">
            <Ruler size={18} />
          </span>
          <span className="min-w-0 flex-1">
            <span className="block text-sm font-semibold text-ink">{t("customers.notes")}</span>
            <span className="block whitespace-pre-wrap text-sm text-muted">
              {clean(customer.notes) || t("customers.noNotes")}
            </span>
          </span>
          <ChevronRight size={18} className="mt-2 text-muted" />
        </Link>

        {/* Bills */}
        {seeMoney && bills.length > 0 && (
          <section>
            <SectionTitle title={t("bills.title")} />
            <Card className="mx-4 overflow-hidden md:mx-0">
              <ul className="divide-y divide-line">
                {bills.map((bill) => (
                  <li key={bill.id}>
                    <Link href={`/bills/${bill.id}`} className="flex items-center gap-3 px-4 py-3 hover:bg-card-2">
                      <ReceiptIndianRupee size={18} className="shrink-0 text-accent-ink" />
                      <span className="min-w-0 flex-1">
                        <span className="block text-[15px] font-medium text-ink">
                          {bill.bill_number}
                          <span className="ml-2 text-xs font-normal text-muted">{formatDate(bill.issued_on, locale)}</span>
                        </span>
                        <span className="block text-sm text-muted">
                          {bill.lines.length === 1 ? t("bills.suitOne") : t("bills.suits", { count: bill.lines.length })}
                          {" · "}
                          {formatMoney(bill.amount_due, locale)} {t("bills.amountDue").toLowerCase()}
                        </span>
                      </span>
                      <BillStatus status={bill.status} />
                    </Link>
                  </li>
                ))}
              </ul>
            </Card>
          </section>
        )}
      </div>

      {/* New order / create bill, always at hand */}
      <div className="pb-safe fixed inset-x-0 bottom-0 z-30 flex gap-2 border-t border-line bg-card/95 px-4 py-3 backdrop-blur md:left-[16.5rem] md:px-8">
        <Link
          href={newOrderHref}
          className="press flex h-12 min-w-0 flex-1 items-center justify-center gap-2 rounded-full bg-card-2 px-4 text-[15px] font-semibold text-accent-ink"
        >
          <Plus size={19} />
          <span className="truncate">{t("customers.newOrder", { name: customer.name })}</span>
        </Link>
        {canBill && customer.unbilled_count > 0 && (
          <Link
            href={`/bills/new?customer=${customer.id}`}
            className="press flex h-12 shrink-0 items-center gap-2 rounded-full bg-accent px-5 text-[15px] font-semibold text-white"
          >
            <ReceiptIndianRupee size={19} />
            {t("pay.createBill")}
          </Link>
        )}
      </div>
    </AppShell>
  );
}
