"use client";

import { useCallback, useMemo, useState } from "react";
import Link from "next/link";
import { CircleCheck, FilePlus, ReceiptIndianRupee, RefreshCw } from "lucide-react";
import { OrderMiniRow } from "../../components/OrderRows";
import AppShell, { HeaderIconButton } from "../../components/AppShell";
import { BillStatus, PaidInFullDialog } from "../../components/Bills";
import {
  Avatar,
  Button,
  Chip,
  EmptyState,
  ErrorBox,
  LinkButton,
  PageHeading,
  SectionTitle,
  Spinner,
  StatTile,
} from "../../components/ui";
import { getBills } from "../../lib/api";
import { useI18n } from "../../lib/i18n";
import { formatDate, formatMoney, orderNumberValue } from "../../lib/orders";

/**
 * Suits that are made (ready or delivered) but whose money isn't recorded as
 * received yet: either no bill has been made, or the bill isn't paid.
 */
function suitsToBill(orders) {
  const done = orders
    .filter((o) => (o.status === "ready" || o.status === "delivered") && o.payment_state !== "paid")
    .sort((a, b) => orderNumberValue(b) - orderNumberValue(a));
  return {
    noBill: done.filter((o) => !o.bill_id),
    unpaidBill: done.filter((o) => o.bill_id),
  };
}

function ToBillList({ title, help, orders, renderAction }) {
  if (orders.length === 0) return null;
  return (
    <section className="mb-6">
      <SectionTitle title={`${title} · ${orders.length}`} help={help} />
      <ul className="divide-y divide-line bg-card md:overflow-hidden md:rounded-2xl md:border md:border-line">
        {orders.map((order) => (
          <OrderMiniRow key={order.id} order={order} action={renderAction(order)} />
        ))}
      </ul>
    </section>
  );
}
import { useResource } from "../../lib/useResource";
import { useOrders } from "../../lib/useOrders";
import { useCan } from "../../lib/roles";

export default function BillsPage() {
  const { t, locale } = useI18n();
  const loader = useCallback(() => getBills(), []);
  const { data: bills, error, loading, reload } = useResource(loader, true, "bills");
  const [filter, setFilter] = useState("toBill");
  const canBill = useCan("makeBills");
  const canRecordPay = useCan("recordPayments");
  const [markPaid, setMarkPaid] = useState(null); // order being marked "already paid"
  const { orders } = useOrders();
  const toBill = useMemo(() => suitsToBill(orders || []), [orders]);
  const toBillCount = toBill.noBill.length + toBill.unpaidBill.length;

  const visible = useMemo(() => {
    if (!bills) return [];
    if (filter === "unpaid") return bills.filter((b) => b.status !== "paid");
    if (filter === "paid") return bills.filter((b) => b.status === "paid");
    return bills;
  }, [bills, filter]);

  const toCollect = (bills || [])
    .filter((b) => b.status !== "paid")
    .reduce((sum, b) => sum + b.amount_due, 0);

  return (
    <AppShell
      feature="bills"
      title={t("bills.title")}
      subtitle={t("bills.subtitle")}
      back="/dashboard"
      actions={
        <HeaderIconButton label={t("common.refresh")} onClick={reload}>
          <RefreshCw size={20} className={loading ? "animate-spin" : ""} />
        </HeaderIconButton>
      }
      fab={canBill ? { href: "/bills/new", label: t("bills.new"), icon: FilePlus } : null}
    >
      <PageHeading
        eyebrow={t("nav.ordersSection")}
        title={t("bills.title")}
        subtitle={t("bills.subtitle")}
        actions={
          canBill && (
            <LinkButton href="/bills/new">
              <FilePlus size={17} />
              {t("bills.new")}
            </LinkButton>
          )
        }
      />

      <ErrorBox error={error} onRetry={reload} className="my-4" />

      {!bills && !error ? (
        <Spinner />
      ) : bills ? (
        <>
          <div className="grid grid-cols-2 gap-3 px-4 pt-3 md:mb-5 md:max-w-xl md:px-0 md:pt-0">
            <StatTile tone="accent" label={t("bills.balanceToCollect")} value={formatMoney(toCollect, locale)} />
            <StatTile label={t("bills.unpaid")} value={bills.filter((b) => b.status !== "paid").length} />
          </div>

          <div className="no-scrollbar flex gap-2 overflow-x-auto px-4 py-3 md:px-0">
            {["toBill", "unpaid", "paid", "all"].map((key) => (
              <Chip key={key} active={filter === key} onClick={() => setFilter(key)}>
                {key === "all" ? t("common.all") : t(`bills.${key}`)}
                {key === "toBill" && toBillCount > 0 ? ` · ${toBillCount}` : ""}
              </Chip>
            ))}
          </div>

          {filter === "toBill" ? (
            toBillCount === 0 ? (
              <EmptyState icon={ReceiptIndianRupee} title={t("bills.toBillEmpty")} />
            ) : (
              <div className="pt-2">
                <ToBillList
                  title={t("bills.noBillYet")}
                  help={t("bills.noBillYetHelp")}
                  orders={toBill.noBill}
                  renderAction={(order) => (
                    <span className="flex flex-col gap-1.5 sm:flex-row">
                      {canRecordPay && (
                        <Button variant="secondary" size="sm" onClick={() => setMarkPaid(order)}>
                          <CircleCheck size={16} />
                          {t("paidFull.short")}
                        </Button>
                      )}
                      {canBill && order.customer_id && (
                        <LinkButton href={`/bills/new?customer=${order.customer_id}&orders=${order.id}`} size="sm">
                          <FilePlus size={16} />
                          {t("pay.makeBill")}
                        </LinkButton>
                      )}
                    </span>
                  )}
                />
                <ToBillList
                  title={t("bills.notPaidYet")}
                  help={t("bills.notPaidYetHelp")}
                  orders={toBill.unpaidBill}
                  renderAction={(order) => (
                    <LinkButton href={`/bills/${order.bill_id}`} variant="secondary" size="sm">
                      {order.bill_number}
                    </LinkButton>
                  )}
                />
              </div>
            )
          ) : visible.length === 0 ? (
            <EmptyState icon={ReceiptIndianRupee} title={t("bills.empty")} />
          ) : (
            <ul className="bg-card md:overflow-hidden md:rounded-2xl md:border md:border-line">
              {visible.map((bill) => (
                <li key={bill.id}>
                  <Link
                    href={`/bills/${bill.id}`}
                    className="flex items-center gap-3 px-4 py-3 transition hover:bg-card-2"
                  >
                    <Avatar name={bill.customer.name} seed={`c${bill.customer.id}`} />
                    <div className="min-w-0 flex-1">
                      <div className="flex items-baseline justify-between gap-2">
                        <p className="truncate text-[16.5px] font-medium text-ink">{bill.customer.name}</p>
                        <span className="shrink-0 text-xs text-muted">{formatDate(bill.issued_on, locale)}</span>
                      </div>
                      <div className="mt-0.5 flex items-center justify-between gap-2">
                        <p className="truncate text-[14.5px] text-muted">
                          {bill.bill_number} ·{" "}
                          {bill.lines.length === 1
                            ? t("bills.suitOne")
                            : t("bills.suits", { count: bill.lines.length })}
                        </p>
                        <span className="shrink-0 text-sm font-semibold text-ink">
                          {formatMoney(bill.amount_due, locale)}
                        </span>
                      </div>
                      <div className="mt-1">
                        <BillStatus status={bill.status} />
                      </div>
                    </div>
                  </Link>
                </li>
              ))}
            </ul>
          )}
        </>
      ) : null}
      {markPaid && <PaidInFullDialog order={markPaid} onClose={() => setMarkPaid(null)} />}
    </AppShell>
  );
}
