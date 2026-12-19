"use client";

import { useState } from "react";
import { Pencil, Plus, Trash2, Wallet } from "lucide-react";
import { addAdvance, deleteAdvance, updateAdvance } from "../lib/api";
import { useI18n } from "../lib/i18n";
import { amount, clean, formatDate, formatMoney, toISODate } from "../lib/orders";
import { useOrders } from "../lib/useOrders";
import { Button, ConfirmDialog, Notice, cx } from "./ui";

/*
 * Advances: money received before the bill, for one suit or for several.
 * The server divides a shared advance and counts every rupee once.
 */

const inputClass =
  "mt-1.5 h-11 w-full rounded-xl border border-line bg-card px-3 text-[16px] outline-none focus:border-accent";

const suitLabel = (order) => `#${order.order_number || order.id}`;

/** This customer's suits that can still get an advance (not paid, not cancelled). */
function openSuits(orders, customerId) {
  return orders.filter(
    (o) => customerId && o.customer_id === customerId && o.payment_state !== "paid" && o.status !== "cancelled"
  );
}

/** Ticks for the suits an advance is for. */
function SuitTicks({ suits, chosen, onChange, locked = [] }) {
  const { t, locale } = useI18n();
  return (
    <ul className="mt-1.5 max-h-52 divide-y divide-line overflow-y-auto rounded-xl border border-line">
      {suits.map((suit) => (
        <li key={suit.id}>
          <label className="flex cursor-pointer items-center gap-3 px-3 py-2.5">
            <input
              type="checkbox"
              checked={chosen.includes(suit.id)}
              disabled={locked.includes(suit.id)}
              onChange={(event) =>
                onChange(event.target.checked ? [...chosen, suit.id] : chosen.filter((id) => id !== suit.id))
              }
              className="h-5 w-5 shrink-0 accent-[var(--accent)]"
            />
            <span className="min-w-0 flex-1 text-sm">
              <span className="font-semibold text-ink">{suitLabel(suit)}</span>
              <span className="text-muted">
                {" · "}
                {suit.payment_state === "paid" ? t("pay.state.paid") : formatDate(suit.order_date, locale)}
              </span>
              <span className="block truncate text-xs text-muted">{clean(suit.what_to_design) || "—"}</span>
            </span>
          </label>
        </li>
      ))}
    </ul>
  );
}

/**
 * Add or change an advance.
 * `preselect`: suits ticked to start with. `advance`: the one being changed.
 */
export function AdvanceDialog({ customerId, preselect = [], advance = null, onClose }) {
  const { t, tError } = useI18n();
  const { orders } = useOrders();
  const [chosen, setChosen] = useState(advance ? advance.orders.map((o) => o.id) : preselect);
  const [value, setValue] = useState(advance ? String(advance.amount) : "");
  const [date, setDate] = useState(advance ? advance.received_on || "" : toISODate(new Date()));
  const [method, setMethod] = useState(advance?.method || null);
  const [note, setNote] = useState(advance?.note || "");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  const covered = new Set([...(advance?.orders || []).map((o) => o.id), ...preselect]);
  const open = openSuits(orders, customerId);
  const suits = [...open, ...orders.filter((o) => covered.has(o.id) && !open.some((s) => s.id === o.id))];
  const paidIds = suits.filter((o) => o.payment_state === "paid").map((o) => o.id);

  const save = async () => {
    const money = Math.round(amount(value) ?? 0);
    if (money <= 0) {
      setError(t("pay.advanceNeeded"));
      return;
    }
    if (chosen.length === 0) {
      setError(t("adv.pickSuit"));
      return;
    }
    setBusy(true);
    setError("");
    const data = { order_ids: chosen, amount: money, received_on: date || null, method, note: note.trim() || null };
    try {
      await (advance ? updateAdvance(advance.id, data) : addAdvance(data));
      onClose(true);
    } catch (err) {
      setError(tError(err));
      setBusy(false);
    }
  };

  return (
    <ConfirmDialog
      open
      tone="primary"
      title={advance ? t("pay.changeAdvance") : t("pay.addAdvance")}
      body={t("adv.help")}
      confirmLabel={t("common.save")}
      busy={busy}
      onCancel={() => onClose(false)}
      onConfirm={save}
    >
      <div className="space-y-3">
        <div className="grid grid-cols-2 gap-3">
          <label className="block">
            <span className="text-[13px] font-medium text-ink-2">{t("pay.advanceAmount")}</span>
            <input
              inputMode="decimal"
              value={value}
              onChange={(event) => setValue(event.target.value)}
              placeholder="0"
              className={inputClass}
            />
          </label>
          <label className="block">
            <span className="text-[13px] font-medium text-ink-2">{t("pay.advanceDate")}</span>
            <input type="date" value={date} onChange={(event) => setDate(event.target.value)} className={inputClass} />
          </label>
        </div>
        {suits.length > 1 && (
          <div>
            <div className="flex items-center justify-between gap-3">
              <span className="text-[13px] font-medium text-ink-2">{t("adv.forWhich")}</span>
              <button
                type="button"
                onClick={() =>
                  setChosen(suits.filter((o) => chosen.includes(o.id) || !paidIds.includes(o.id)).map((o) => o.id))
                }
                className="text-[13px] font-medium text-accent-ink"
              >
                {t("adv.all")}
              </button>
            </div>
            <SuitTicks suits={suits} chosen={chosen} onChange={setChosen} locked={paidIds} />
          </div>
        )}
        <div className="flex flex-wrap gap-2">
          {["cash", "upi", "other"].map((key) => (
            <button
              key={key}
              type="button"
              aria-pressed={method === key}
              onClick={() => setMethod(method === key ? null : key)}
              className={cx(
                "h-9 rounded-full px-3.5 text-sm transition",
                method === key ? "bg-accent font-medium text-white" : "bg-card-2 text-ink-2"
              )}
            >
              {t(`adv.method.${key}`)}
            </button>
          ))}
        </div>
        <input
          value={note}
          onChange={(event) => setNote(event.target.value)}
          placeholder={t("adv.note")}
          aria-label={t("adv.note")}
          maxLength={300}
          className={inputClass}
        />
        {error && <Notice tone="error">{error}</Notice>}
      </div>
    </ConfirmDialog>
  );
}

const iconButton = "flex h-9 w-9 shrink-0 items-center justify-center rounded-full text-muted transition";

/** "₹5,000 · 2 Oct · cash" and the suits it is for. */
function AdvanceLine({ advance, onEdit, onDelete }) {
  const { t, locale } = useI18n();
  const count = advance.orders.length;
  return (
    <li className="flex items-start gap-1 py-2.5">
      <div className="min-w-0 flex-1 text-sm">
        <p className="text-ink">
          <b className="font-semibold">{formatMoney(advance.amount, locale)}</b>
          {advance.received_on && ` · ${formatDate(advance.received_on, locale)}`}
          {advance.method && ` · ${t(`adv.method.${advance.method}`)}`}
        </p>
        <p className="text-xs text-muted">
          {count > 1 ? t("adv.forSuits", { count }) : t("adv.forOne")}: {advance.orders.map(suitLabel).join(", ")}
        </p>
        {advance.note && <p className="text-xs text-muted">{advance.note}</p>}
      </div>
      {onEdit && (
        <button type="button" onClick={onEdit} aria-label={t("pay.changeAdvance")} title={t("pay.changeAdvance")} className={cx(iconButton, "hover:bg-card-2")}>
          <Pencil size={15} />
        </button>
      )}
      {onDelete && (
        <button type="button" onClick={onDelete} aria-label={t("adv.delete")} title={t("adv.delete")} className={cx(iconButton, "hover:bg-danger-soft hover:text-danger")}>
          <Trash2 size={15} />
        </button>
      )}
    </li>
  );
}

/** A list of advances, with add / change / delete when allowed. */
export function AdvanceList({ advances = [], customerId, preselect = [], canEdit, canAdd = canEdit, onChanged }) {
  const { t, locale, tError } = useI18n();
  const [editing, setEditing] = useState(null); // an advance, or "new"
  const [deleting, setDeleting] = useState(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  const remove = async () => {
    setBusy(true);
    setError("");
    try {
      await deleteAdvance(deleting.id);
      setDeleting(null);
      onChanged?.();
    } catch (err) {
      setError(tError(err));
    } finally {
      setBusy(false);
    }
  };

  return (
    <>
      {advances.length > 0 && (
        <ul className="divide-y divide-line">
          {advances.map((advance) => (
            <AdvanceLine
              key={advance.id}
              advance={advance}
              onEdit={canEdit ? () => setEditing(advance) : null}
              onDelete={canEdit ? () => setDeleting(advance) : null}
            />
          ))}
        </ul>
      )}
      {canAdd && (
        <Button variant="secondary" size="sm" className="my-2" onClick={() => setEditing("new")}>
          {advances.length > 0 ? <Plus size={16} /> : <Wallet size={16} />}
          {advances.length > 0 ? t("adv.addAnother") : t("pay.addAdvance")}
        </Button>
      )}
      {editing && (
        <AdvanceDialog
          customerId={customerId}
          preselect={preselect}
          advance={editing === "new" ? null : editing}
          onClose={(saved) => {
            setEditing(null);
            if (saved) onChanged?.();
          }}
        />
      )}
      <ConfirmDialog
        open={Boolean(deleting)}
        title={t("adv.deleteTitle", { amount: formatMoney(deleting?.amount ?? 0, locale) })}
        body={error || t("adv.deleteHelp")}
        confirmLabel={t("common.delete")}
        busy={busy}
        onConfirm={remove}
        onCancel={() => {
          setDeleting(null);
          setError("");
        }}
      />
    </>
  );
}

/** A suit's advance in a few words: "Advance received: ₹5,000 for 3 suits". */
export function AdvanceNote({ order }) {
  const { t, locale } = useI18n();
  const advances = order.advances || [];
  if (advances.length === 0) return null;
  const words = advances.map((a) => {
    const money = formatMoney(a.amount, locale);
    return a.orders.length > 1 ? `${money} ${t("adv.forSuits", { count: a.orders.length })}` : money;
  });
  return (
    <span className="block text-xs text-muted">
      {t("pay.advance")}: {words.join(" + ")}
    </span>
  );
}

/** On a new order: the advance typed above is also for these other suits. */
export function AdvanceAlsoFor({ form, onChange, inBatch }) {
  const { t } = useI18n();
  const { orders } = useOrders();
  const suits = openSuits(orders, form.customer_id);
  if (!amount(form.advance_amount) || (suits.length === 0 && !inBatch)) return null;
  return (
    <div className="rounded-xl bg-card-2 p-3 sm:col-span-2">
      <p className="text-[13px] font-medium text-ink-2">{t("adv.alsoFor")}</p>
      {inBatch && (
        <label className="mt-2 flex cursor-pointer items-start gap-3 text-sm text-ink">
          <input
            type="checkbox"
            checked={Boolean(form.advance_for_all_new)}
            onChange={(event) => onChange("advance_for_all_new", event.target.checked)}
            className="mt-0.5 h-5 w-5 shrink-0 accent-[var(--accent)]"
          />
          <span>
            {t("adv.allInUpload")}
            <span className="block text-xs text-muted">{t("adv.allInUploadHelp")}</span>
          </span>
        </label>
      )}
      {suits.length > 0 && (
        <SuitTicks
          suits={suits}
          chosen={form.advance_order_ids || []}
          onChange={(ids) => onChange("advance_order_ids", ids)}
        />
      )}
    </div>
  );
}
