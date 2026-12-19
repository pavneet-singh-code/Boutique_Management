"use client";

import { useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { CircleCheck, Combine, FilePlus, ReceiptIndianRupee, Send } from "lucide-react";
import { combineBills } from "../lib/api";
import { useI18n } from "../lib/i18n";
import { useCan } from "../lib/roles";
import { formatMoney, receivedOf } from "../lib/orders";
import { AdvanceList, AdvanceNote } from "./Advances";
import { BillStatus, PaidInFullDialog } from "./Bills";
import { OrderMiniRow } from "./OrderRows";
import { ConfirmDialog, LinkButton, Button, Notice, cx } from "./ui";

/** A heading with a total, then its suits. */
function Group({ title, total, tone = "default", action, children }) {
  const tones = {
    default: "text-ink",
    danger: "text-danger",
    ok: "text-sage-ink",
  };
  return (
    <section className="overflow-hidden rounded-3xl border border-white bg-card shadow-sm">
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-line px-4 py-3">
        <div>
          <h3 className="font-semibold text-ink">{title}</h3>
          {total && <p className={cx("text-sm font-semibold", tones[tone])}>{total}</p>}
        </div>
        {action}
      </div>
      {children}
    </section>
  );
}

/**
 * A customer's suits by payment: ready / delivered without a bill, billed but
 * not paid (with "combine into one bill"), still being made, and paid.
 */
export default function CustomerPayments({ customer, suits, canBill, onChanged }) {
  const { t, locale, tError } = useI18n();
  const canRecordPay = useCan("recordPayments");
  const [markPaid, setMarkPaid] = useState(null);
  const router = useRouter();
  const [confirm, setConfirm] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  const advances = customer.advances || [];
  const paid = suits.filter((o) => o.payment_state === "paid");
  const unpaid = suits.filter((o) => o.payment_state !== "paid");
  const notBilled = unpaid.filter((o) => !o.bill_id && (o.status === "ready" || o.status === "delivered"));
  const making = unpaid.filter((o) => !o.bill_id && o.status !== "ready" && o.status !== "delivered" && o.status !== "cancelled");
  const billed = unpaid.filter((o) => o.bill_id);
  const openBills = (customer.bills || []).filter((b) => b.status !== "paid").sort((a, b) => a.id - b.id);
  const owed = openBills.reduce((sum, b) => sum + b.amount_due, 0);
  const received = paid.reduce((sum, o) => sum + receivedOf(o), 0);

  const combine = async () => {
    setBusy(true);
    setError("");
    try {
      const bill = await combineBills(openBills.map((b) => b.id));
      router.push(`/bills/${bill.id}`);
    } catch (err) {
      setError(tError(err));
      setBusy(false);
      setConfirm(false);
    }
  };

  const suitList = (orders, extra, action) => (
    <ul className="divide-y divide-line">
      {orders.map((order) => (
        <OrderMiniRow key={order.id} order={order} extra={extra?.(order)} action={action?.(order)} />
      ))}
    </ul>
  );

  return (
    <div className="space-y-4 px-4 md:px-0">
      {error && <Notice tone="error">{error}</Notice>}

      {customer.extra_paid > 0 && (
        <Notice tone="warn">
          <b>{t("adv.extraPaid", { amount: formatMoney(customer.extra_paid, locale) })}</b>
          <span className="block text-sm">{t("adv.extraPaidHelp")}</span>
        </Notice>
      )}

      {/* Advances: each for one or several suits */}
      {(advances.length > 0 || unpaid.length > 0) && (
        <Group
          title={t("adv.title")}
          total={
            advances.length > 0
              ? t("custpay.received", { amount: formatMoney(advances.reduce((sum, a) => sum + a.amount, 0), locale) })
              : null
          }
        >
          <div className="px-4 py-1">
            <AdvanceList
              advances={advances}
              customerId={customer.id}
              canEdit={canRecordPay}
              canAdd={canRecordPay && unpaid.length > 0}
              onChanged={onChanged}
            />
          </div>
        </Group>
      )}

      {/* Billed, not paid: one bill to send */}
      {billed.length > 0 && (
        <Group
          title={t("custpay.billedUnpaid", { count: billed.length })}
          total={t("custpay.toCollect", { amount: formatMoney(owed, locale) })}
          tone="danger"
          action={
            openBills.length > 1 && canBill ? (
              <Button size="sm" onClick={() => setConfirm(true)} disabled={busy}>
                <Combine size={16} />
                {t("custpay.combine", { count: openBills.length })}
              </Button>
            ) : openBills.length === 1 ? (
              <LinkButton href={`/bills/${openBills[0].id}`} size="sm">
                <Send size={16} />
                {t("custpay.openToSend")}
              </LinkButton>
            ) : null
          }
        >
          <ul className="divide-y divide-line border-b border-line bg-card-2/50">
            {openBills.map((bill) => (
              <li key={bill.id}>
                <Link href={`/bills/${bill.id}`} className="flex items-center gap-3 px-4 py-2.5 hover:bg-card-2">
                  <ReceiptIndianRupee size={17} className="shrink-0 text-accent-ink" />
                  <span className="min-w-0 flex-1 text-sm">
                    <b className="font-semibold text-ink">{bill.bill_number}</b>
                    <span className="text-muted">
                      {" · "}
                      {bill.lines.length === 1 ? t("bills.suitOne") : t("bills.suits", { count: bill.lines.length })}
                      {" · "}
                      {formatMoney(bill.amount_due, locale)}
                    </span>
                  </span>
                  <BillStatus status={bill.status} />
                </Link>
              </li>
            ))}
          </ul>
          {suitList(billed, (order) => (
            <span className="text-xs text-muted">
              {order.bill_number} · {t("pay.balance")}: {formatMoney(order.balance ?? 0, locale)}
            </span>
          ))}
        </Group>
      )}

      {/* Ready or delivered, no bill yet */}
      {notBilled.length > 0 && (
        <Group
          title={t("custpay.notBilled", { count: notBilled.length })}
          action={
            canBill ? (
              <LinkButton
                href={`/bills/new?customer=${customer.id}&orders=${notBilled.map((o) => o.id).join(",")}`}
                size="sm"
              >
                <FilePlus size={16} />
                {notBilled.length > 1 ? t("custpay.oneBillForAll") : t("pay.makeBill")}
              </LinkButton>
            ) : null
          }
        >
          {suitList(
            notBilled,
            (order) => <AdvanceNote order={order} />,
            (order) =>
              canRecordPay ? (
                <Button variant="secondary" size="sm" onClick={() => setMarkPaid(order)}>
                  <CircleCheck size={16} />
                  {t("paidFull.short")}
                </Button>
              ) : null
          )}
        </Group>
      )}

      {/* Still being made */}
      {making.length > 0 && (
        <Group title={t("custpay.making", { count: making.length })}>
          {suitList(making, (order) => (
            <AdvanceNote order={order} />
          ))}
        </Group>
      )}

      {/* Paid */}
      {paid.length > 0 && (
        <Group
          title={t("custpay.paid", { count: paid.length })}
          total={t("custpay.received", { amount: formatMoney(received, locale) })}
          tone="ok"
        >
          {suitList(paid, (order) => (
            <span className="flex items-center gap-1 text-xs text-sage-ink">
              <CircleCheck size={13} />
              {formatMoney(receivedOf(order), locale)}
              {order.bill_number ? ` · ${order.bill_number}` : ""}
            </span>
          ))}
        </Group>
      )}

      {markPaid && (
        <PaidInFullDialog
          order={markPaid}
          onClose={(saved) => {
            setMarkPaid(null);
            if (saved) onChanged?.();
          }}
        />
      )}

      <ConfirmDialog
        open={confirm}
        tone="primary"
        title={t("custpay.combineTitle", { count: openBills.length })}
        body={t("custpay.combineBody", {
          bills: openBills.map((b) => b.bill_number).join(", "),
          amount: formatMoney(owed, locale),
        })}
        confirmLabel={t("custpay.combineConfirm")}
        busy={busy}
        onCancel={() => setConfirm(false)}
        onConfirm={combine}
      />
    </div>
  );
}
