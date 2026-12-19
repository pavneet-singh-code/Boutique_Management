"use client";

import { useState } from "react";
import { TriangleAlert } from "lucide-react";
import { useI18n } from "../lib/i18n";
import {
  amount,
  clean,
  dateInNumberMonth,
  formatDate,
  formatMoney,
  formatMonth,
  hasSharedAdvance,
  isUnclear,
  monthKeyOf,
  numberDateMismatch,
  parseDate,
  toISODate,
} from "../lib/orders";
import { useCan } from "../lib/roles";
import { AdvanceAlsoFor } from "./Advances";
import CustomerPicker from "./CustomerPicker";
import { itemsToForm, itemsToPayload, PartsEditor } from "./Parts";
import { cx } from "./ui";

export const ORDER_FIELDS = [
  "order_number",
  "customer_name",
  "additional_info",
  "order_date",
  "deliver_date",
  "contact_number",
  "what_to_design",
  "advance_amount",
  "advance_date",
  "estimated_total",
  "trial_date",
];

/** Turns an order from the API or a scan into form-friendly values.
 *  Scans use the form's box names: advance_payment / total_amount. */
export function toFormValues(order = {}) {
  const form = {
    needs_review: Boolean(order.needs_review),
    customer_id: order.customer_id ?? null,
  };
  for (const field of ORDER_FIELDS) form[field] = clean(order[field]);
  if (!form.advance_amount) form.advance_amount = clean(order.advance_payment);
  if (!form.estimated_total) form.estimated_total = clean(order.total_amount);
  if (order.customer?.name && order.customer_id) form.customer_name = order.customer.name;
  form.order_date = toISODate(order.order_date);
  form.deliver_date = toISODate(order.deliver_date);
  form.advance_date = toISODate(order.advance_date);
  form.trial_date = toISODate(order.trial_date);
  // Paid without a bill (e.g. old orders). Suits on a bill are paid through the bill.
  form.on_bill = Boolean(order.bill_id);
  form.paid_in_full = !order.bill_id && order.payment_state === "paid";
  form.paid_total = form.paid_in_full && order.final_total != null ? String(order.final_total) : "";
  form.paid_on = form.paid_in_full ? toISODate(order.final_payment_date) : "";
  // An advance for several suits is changed as an advance, not in this form.
  form.is_saved = Boolean(order.id);
  form.advances = order.advances || [];
  form.advance_shared = hasSharedAdvance(order);
  form.advance_order_ids = []; // new order: other suits this advance is for
  form.advance_for_all_new = false;
  // Dress parts (suit, salwar…) with their measurements.
  form.items = itemsToForm(order.items || []);
  return form;
}

/** Turns form values back into an API payload. */
export function toPayload(form) {
  const payload = {
    needs_review: Boolean(form.needs_review),
    customer_id: form.customer_id || null,
  };
  for (const field of ORDER_FIELDS) {
    const value = String(form[field] ?? "").trim();
    payload[field] = value || null;
  }
  if (!form.on_bill) {
    payload.paid_in_full = Boolean(form.paid_in_full);
    if (form.paid_in_full) {
      payload.paid_total = amount(form.paid_total) ?? null;
      payload.paid_on = form.paid_on || null;
    }
  }
  if (form.advance_shared) {
    delete payload.advance_amount;
    delete payload.advance_date;
  }
  if (!form.is_saved && payload.advance_amount) {
    payload.advance_order_ids = form.advance_order_ids || [];
    payload.advance_for_all_new = Boolean(form.advance_for_all_new);
  }
  payload.items = itemsToPayload(form.items || []);
  return payload;
}

const inputClass =
  "mt-1.5 w-full rounded-xl border border-line bg-card px-3.5 text-[16px] text-ink outline-none transition placeholder:text-muted/70 focus:border-accent focus:ring-2 focus:ring-accent/15 md:text-sm";

function Field({ label, hint, warn, full, children }) {
  return (
    <label className={cx("block", full && "sm:col-span-2")}>
      <span className="text-[13px] font-medium text-ink-2">{label}</span>
      {children}
      {warn && (
        <span className="mt-1.5 flex items-center gap-1.5 text-xs text-warn-ink">
          <TriangleAlert size={13} className="shrink-0" />
          {warn}
        </span>
      )}
      {hint && !warn && <span className="mt-1 block text-xs text-muted">{hint}</span>}
    </label>
  );
}

function Group({ title, children }) {
  return (
    <fieldset className="rounded-2xl border border-line bg-card p-4 md:p-6">
      <legend className="px-1 text-xs font-semibold uppercase tracking-[0.12em] text-accent-ink">
        {title}
      </legend>
      <div className="grid gap-4 sm:grid-cols-2">{children}</div>
    </fieldset>
  );
}

/**
 * Editable order details.
 * original: the raw order (to point out values the scanner couldn't read).
 */
/**
 * `matchMonth`: when the order number is typed, move the order date into the
 * number's month (Add Order). Without it (scans), a one-tap button is offered.
 * `inBatch`: more orders are being added with this one (upload), so its
 * advance can be for all of the customer's suits in the upload.
 */
export default function OrderForm({ value, onChange, original = {}, matchMonth = false, inBatch = false }) {
  const { t, locale } = useI18n();
  const seeMoney = useCan("money");
  const [movedTo, setMovedTo] = useState(null); // date the order date was just moved to

  const scanName = { advance_amount: "advance_payment", estimated_total: "total_amount" };
  const warnFor = (field) => {
    const raw = original[field] ?? original[scanName[field]];
    if (isUnclear(raw)) return t("review.unclear");
    if ((field === "order_date" || field === "deliver_date") && clean(raw) && !parseDate(raw)) {
      return `${t("review.unclear")}: “${clean(raw)}”`;
    }
    return null;
  };

  const text = (field, props = {}) => (
    <input
      type="text"
      value={value[field] ?? ""}
      onChange={(event) => onChange(field, event.target.value)}
      className={cx(inputClass, "h-12 md:h-11")}
      {...props}
    />
  );

  // The order number says which month the order belongs to (261033 = October 2026).
  const mismatchMonth = numberDateMismatch(value.order_number, value.order_date);
  const fixedDate = dateInNumberMonth(value.order_number, value.order_date);
  const dateMismatch = mismatchMonth ? (
    <span className="block">
      {t("number.dateMismatch", {
        number: clean(value.order_number),
        month: formatMonth(mismatchMonth, locale),
        dateMonth: formatMonth(monthKeyOf(parseDate(value.order_date)), locale),
      })}
      {fixedDate && (
        <button
          type="button"
          onClick={() => onChange("order_date", fixedDate)}
          className="press mt-1.5 inline-flex h-8 items-center rounded-full bg-card px-3 text-xs font-bold text-accent-ink shadow-sm ring-1 ring-line"
        >
          {t("number.useNumberMonth", { date: formatDate(fixedDate, locale) })}
        </button>
      )}
    </span>
  ) : null;

  // Typing the order number moves the date into its month (Add Order only).
  const changeNumber = (next) => {
    onChange("order_number", next);
    if (!matchMonth) return;
    const moved = dateInNumberMonth(next, value.order_date);
    if (moved) {
      onChange("order_date", moved);
      setMovedTo(moved);
    }
  };

  const estimate = amount(value.estimated_total);
  const advance = amount(value.advance_amount) ?? 0;
  const expected = estimate != null ? Math.max(0, estimate - advance) : null;

  return (
    <div className="space-y-4 md:space-y-5">
      <Group title={t("edit.customerSection")}>
        <Field label={t("field.customer")} warn={warnFor("customer_name")}>
          <CustomerPicker
            value={value}
            inputClassName={cx(inputClass, "h-12 md:h-11")}
            warn={warnFor("customer_name")}
            onChange={(changes) => {
              for (const [field, next] of Object.entries(changes)) onChange(field, next);
              if ("customer_id" in changes) onChange("advance_order_ids", []);
            }}
          />
        </Field>
        <Field label={t("field.contact")} warn={warnFor("contact_number")}>
          {text("contact_number", { type: "tel", inputMode: "tel", autoComplete: "off" })}
        </Field>
        <Field label={t("field.additional")} warn={warnFor("additional_info")} full>
          {text("additional_info")}
        </Field>
      </Group>

      <Group title={t("edit.orderSection")}>
        <Field
          label={t("field.orderNumber")}
          warn={warnFor("order_number")}
          hint={movedTo && movedTo === value.order_date ? t("number.dateMoved", { date: formatDate(movedTo, locale) }) : null}
        >
          {text("order_number", { inputMode: "numeric", onChange: (event) => changeNumber(event.target.value) })}
        </Field>
        <div className="hidden sm:block" />
        <Field label={t("field.orderDate")} warn={warnFor("order_date") || dateMismatch}>
          <input
            type="date"
            value={value.order_date ?? ""}
            onChange={(event) => onChange("order_date", event.target.value)}
            className={cx(inputClass, "h-12 md:h-11")}
          />
        </Field>
        <Field label={t("field.deliverDate")} warn={warnFor("deliver_date")}>
          <input
            type="date"
            value={value.deliver_date ?? ""}
            onChange={(event) => onChange("deliver_date", event.target.value)}
            className={cx(inputClass, "h-12 md:h-11")}
          />
        </Field>
        <Field label={t("field.trialDate")}>
          <input
            type="date"
            value={value.trial_date ?? ""}
            onChange={(event) => onChange("trial_date", event.target.value)}
            className={cx(inputClass, "h-12 md:h-11")}
          />
        </Field>
        <div className="hidden sm:block" />
        <Field label={t("field.design")} warn={warnFor("what_to_design")} full>
          <textarea
            rows={3}
            value={value.what_to_design ?? ""}
            onChange={(event) => onChange("what_to_design", event.target.value)}
            className={cx(inputClass, "resize-y py-3 leading-6")}
          />
        </Field>
      </Group>

      <fieldset className="rounded-2xl border border-line bg-card p-4 md:p-6">
        <legend className="px-1 text-xs font-semibold uppercase tracking-[0.12em] text-accent-ink">
          {t("parts.title")}
        </legend>
        <p className="mb-3 text-sm text-muted">{t("parts.formHelp")}</p>
        <PartsEditor
          items={value.items || []}
          customerId={value.customer_id}
          onChange={(items) => onChange("items", items)}
        />
      </fieldset>

      {seeMoney && (
      <Group title={t("edit.paymentSection")}>
        {value.advance_shared ? (
          <div className="rounded-xl bg-card-2 px-4 py-3 text-sm text-ink-2 sm:col-span-2">
            {value.advances.map((a) => (
              <p key={a.id}>
                {t("pay.advance")}: <b>{formatMoney(a.amount, locale)}</b>
                {a.received_on && ` · ${formatDate(a.received_on, locale)}`}
                {a.orders.length > 1 && ` · ${t("adv.forSuits", { count: a.orders.length })}`}
              </p>
            ))}
            <p className="mt-1 text-xs text-muted">{t("adv.changeElsewhere")}</p>
          </div>
        ) : (
          <>
            <Field label={`${t("pay.advance")} (₹)`} warn={warnFor("advance_amount")}>
              {text("advance_amount", { inputMode: "decimal" })}
            </Field>
            <Field label={t("pay.advanceDate")} warn={warnFor("advance_date")}>
              <input
                type="date"
                value={value.advance_date ?? ""}
                onChange={(event) => onChange("advance_date", event.target.value)}
                className={cx(inputClass, "h-12 md:h-11")}
              />
            </Field>
            {!value.is_saved && <AdvanceAlsoFor form={value} onChange={onChange} inBatch={inBatch} />}
          </>
        )}
        <Field
          label={`${t("pay.estimate")} (₹)`}
          warn={warnFor("estimated_total")}
          hint={t("pay.estimateHelp")}
          full
        >
          {text("estimated_total", { inputMode: "decimal" })}
        </Field>
        {expected != null && !value.paid_in_full && (
          <div className="flex items-center justify-between rounded-xl bg-card-2 px-4 py-3 sm:col-span-2">
            <span className="text-sm text-muted">
              {t("pay.estimate")} − {t("pay.advance")}
            </span>
            <span className="text-base font-semibold text-ink">{formatMoney(expected, locale)}</span>
          </div>
        )}

        {value.on_bill ? (
          <p className="rounded-xl bg-card-2 px-4 py-3 text-sm text-muted sm:col-span-2">{t("paidFull.onBill")}</p>
        ) : (
          <div className="sm:col-span-2">
            <label className="flex cursor-pointer items-center justify-between gap-4 rounded-xl bg-sage-soft/60 px-4 py-3">
              <span>
                <span className="block text-[15px] font-semibold text-ink">{t("paidFull.label")}</span>
                <span className="block text-xs text-muted">{t("paidFull.help")}</span>
              </span>
              <span className="relative inline-flex shrink-0">
                <input
                  type="checkbox"
                  checked={Boolean(value.paid_in_full)}
                  onChange={(event) => {
                    const on = event.target.checked;
                    onChange("paid_in_full", on);
                    if (on && !value.paid_total) {
                      onChange("paid_total", clean(value.estimated_total) || clean(value.advance_amount) || "");
                    }
                    if (on && !value.paid_on) onChange("paid_on", value.deliver_date || value.order_date || "");
                  }}
                  className="peer sr-only"
                />
                <span className="h-7 w-12 rounded-full bg-line transition peer-checked:bg-accent peer-focus-visible:ring-2 peer-focus-visible:ring-accent/40" />
                <span className="absolute left-1 top-1 h-5 w-5 rounded-full bg-white shadow transition peer-checked:translate-x-5" />
              </span>
            </label>
            {value.paid_in_full && (
              <div className="mt-3 grid gap-4 sm:grid-cols-2">
                <Field label={t("paidFull.total")} hint={t("paidFull.totalHelp")}>
                  {text("paid_total", { inputMode: "decimal" })}
                </Field>
                <Field label={t("paidFull.on")}>
                  <input
                    type="date"
                    value={value.paid_on ?? ""}
                    onChange={(event) => onChange("paid_on", event.target.value)}
                    className={cx(inputClass, "h-12 md:h-11")}
                  />
                </Field>
              </div>
            )}
          </div>
        )}
      </Group>
      )}

      <label className="flex cursor-pointer items-center justify-between gap-4 rounded-2xl border border-line bg-card p-4 md:p-5">
        <span>
          <span className="block text-[15px] font-medium text-ink">
            {t("field.needsReview")}
          </span>
          <span className="mt-0.5 block text-xs text-muted">
            {t("review.toggleHelp")}
          </span>
        </span>
        <span className="relative inline-flex shrink-0">
          <input
            type="checkbox"
            checked={Boolean(value.needs_review)}
            onChange={(event) => onChange("needs_review", event.target.checked)}
            className="peer sr-only"
          />
          <span className="h-7 w-12 rounded-full bg-line transition peer-checked:bg-warn peer-focus-visible:ring-2 peer-focus-visible:ring-accent/40" />
          <span className="absolute left-1 top-1 h-5 w-5 rounded-full bg-white shadow transition peer-checked:translate-x-5" />
        </span>
      </label>
    </div>
  );
}
