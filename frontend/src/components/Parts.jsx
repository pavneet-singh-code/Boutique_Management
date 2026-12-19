"use client";

import { useCallback, useState } from "react";
import { Check, History, Layers, LoaderCircle, Pencil, Plus, Trash2, X } from "lucide-react";
import { deleteMeasurements, getCustomerMeasurements, getParts, updateOrder } from "../lib/api";
import { useI18n } from "../lib/i18n";
import { formatDate } from "../lib/orders";
import { useResource } from "../lib/useResource";
import { Button, ConfirmDialog, SectionTitle, cx } from "./ui";
import PartArt from "./PartArt";

/*
 * Dress parts (suit, salwar, lehenga…) and their measurements.
 * Measurement names are always shown in English and Hindi together
 * ("Length / लंबाई"); the rest of the screen follows the app language.
 */

/** Every part with its measurements: { units, parts: [{ key, en, hi, fields }] }. */
export function usePartsCatalog() {
  return useResource(getParts, true, "parts").data;
}

/** The same, with the error and a retry (for screens that can't work without it). */
function usePartsCatalogState() {
  const { data, error, reload, loading } = useResource(getParts, true, "parts");
  return { catalog: data, error, reload, loading };
}

export function findPart(catalog, key) {
  return catalog?.parts.find((part) => part.key === key) || { key, en: key, hi: "", fields: [] };
}

export function partName(part, locale) {
  return (locale === "hi" && part.hi) || part.en;
}

/** "Length / लंबाई" */
export function bilingual(field) {
  return field.hi ? `${field.en} / ${field.hi}` : field.en;
}

let nextUid = 1;
const uid = () => `new-${nextUid++}`;

/** Parts from the API → editable form values. */
export function itemsToForm(items = []) {
  return items.map((item) => ({
    uid: `item-${item.id}`,
    id: item.id,
    part: item.part,
    values: { ...(item.values || {}) },
    units: { ...(item.units || {}) }, // each measurement's own unit: { chest: "cm" }
    extras: (item.extras || []).map((extra) => ({ ...extra, unit: extra.unit || "in" })),
    note: item.note || "",
    from_measurement_id: item.from_measurement_id ?? null,
    from: item.measured_on ? { taken_on: item.measured_on } : null,
  }));
}

/** Editable form values → what the API takes. */
export function itemsToPayload(items = []) {
  return items.map((item) => {
    const values = Object.fromEntries(
      Object.entries(item.values).map(([key, value]) => [key, String(value ?? "").trim()]).filter(([, v]) => v)
    );
    return {
    id: item.id ?? null,
    part: item.part,
    unit: "in",
    values,
    units: Object.fromEntries(Object.keys(values).map((key) => [key, item.units[key] || "in"])),
    extras: item.extras
      .map((extra) => ({ label: extra.label.trim(), value: String(extra.value ?? "").trim(), unit: extra.unit || "in" }))
      .filter((extra) => extra.label && extra.value),
    note: item.note.trim() || null,
    from_measurement_id: item.from_measurement_id ?? null,
    };
  });
}

/** A new card for this part, filled from the customer's last measurements for it. */
function newItem(part, last) {
  if (!last) return { uid: uid(), part, values: {}, units: {}, extras: [], note: "", from_measurement_id: null, from: null };
  return {
    uid: uid(),
    part,
    values: { ...last.values },
    units: { ...(last.units || {}) },
    extras: last.extras.map((extra) => ({ ...extra, unit: extra.unit || "in" })),
    note: "",
    from_measurement_id: last.id,
    from: last,
  };
}

/** A customer's measurement sets, newest first ([] without a customer). */
export function useCustomerMeasurements(customerId) {
  const loader = useCallback(
    () => (customerId ? getCustomerMeasurements(customerId) : Promise.resolve([])).then((sets) => ({ customerId, sets })),
    [customerId]
  );
  const { data, reload } = useResource(loader, true);
  // Ignore what was loaded for another customer while the new one loads.
  return { sets: data && data.customerId === customerId ? data.sets : [], reload };
}

function FromLine({ from, onClear }) {
  const { t, locale } = useI18n();
  return (
    <p className="flex flex-wrap items-center gap-x-2 gap-y-1 rounded-xl bg-teal-soft px-3 py-2 text-[13px] text-teal-ink">
      <History size={14} className="shrink-0" />
      <span className="flex-1">
        {t("parts.fromLast", { date: formatDate(from.taken_on, locale) })}
        {from.order_number && ` · ${t("parts.fromOrder", { number: from.order_number })}`}
      </span>
      {onClear && (
        <button type="button" onClick={onClear} className="font-medium underline underline-offset-2">
          {t("parts.startEmpty")}
        </button>
      )}
    </p>
  );
}

const input =
  "mt-1 h-11 w-full rounded-xl border border-line bg-card px-3 text-[16px] text-ink outline-none transition focus:border-accent focus:ring-2 focus:ring-accent/15 md:text-sm";

/** Inch or cm, for one measurement (inch unless changed). */
function UnitSwitch({ value = "in", onChange, label }) {
  const { t } = useI18n();
  return (
    <div role="group" aria-label={label} className="mt-1 flex h-11 shrink-0 rounded-xl bg-card-2 p-0.5 text-[12px]">
      {["in", "cm"].map((unit) => (
        <button
          key={unit}
          type="button"
          aria-pressed={value === unit}
          title={t(`parts.unit.${unit}`)}
          onClick={() => onChange(unit)}
          className={cx(
            "min-w-[2.1rem] rounded-[0.6rem] px-1.5 transition",
            value === unit ? "bg-card font-semibold text-ink shadow-sm" : "text-muted"
          )}
        >
          {t(`parts.unitShort.${unit}`)}
        </button>
      ))}
    </div>
  );
}

function PartCard({ item, part, last, onChange, onRemove }) {
  const { t, locale } = useI18n();
  const set = (changes) => onChange({ ...item, ...changes });
  const setValue = (key, value) => set({ values: { ...item.values, [key]: value } });
  const setExtra = (index, changes) =>
    set({ extras: item.extras.map((extra, i) => (i === index ? { ...extra, ...changes } : extra)) });
  const empty = Object.values(item.values).every((v) => !String(v ?? "").trim()) && item.extras.length === 0;

  return (
    <div className="rounded-2xl border border-line bg-card p-4">
      <div className="flex flex-wrap items-center gap-2">
        <PartArt part={item.part} animate className="h-14 w-12 shrink-0" />
        <p className="flex-1 text-[16px] font-semibold text-ink">{partName(part, locale)}</p>
        <button
          type="button"
          onClick={onRemove}
          aria-label={t("parts.remove")}
          title={t("parts.remove")}
          className="flex h-9 w-9 items-center justify-center rounded-full text-muted transition hover:bg-danger-soft hover:text-danger"
        >
          <Trash2 size={16} />
        </button>
      </div>

      {item.from && (
        <div className="mt-3">
          <FromLine
            from={item.from}
            onClear={() => set({ values: {}, units: {}, extras: [], from: null, from_measurement_id: null })}
          />
        </div>
      )}
      {!item.from && empty && last && (
        <button
          type="button"
          onClick={() => {
            const filled = newItem(item.part, last);
            set({ units: filled.units, values: filled.values, extras: filled.extras, from: last, from_measurement_id: last.id });
          }}
          className="mt-3 flex items-center gap-1.5 text-[13px] font-medium text-accent-ink"
        >
          <History size={14} />
          {t("parts.useLast", { date: formatDate(last.taken_on, locale) })}
        </button>
      )}

      {part.fields.length > 0 && (
        // On phones one per line with a wide box, so "45 + 1" is never cut off.
        <div className="mt-3 grid gap-x-3 gap-y-1.5 sm:grid-cols-2 sm:gap-y-3 lg:grid-cols-3">
          {part.fields.map((field) => (
            <div key={field.key} className="flex min-w-0 items-center gap-2 sm:block">
              <label htmlFor={`${item.uid}-${field.key}`} className="w-[36%] shrink-0 text-[12.5px] font-medium leading-tight text-ink-2 sm:block sm:w-auto sm:truncate" title={bilingual(field)}>
                {bilingual(field)}
              </label>
              <div className="flex min-w-0 flex-1 gap-1.5">
                <input
                  id={`${item.uid}-${field.key}`}
                  autoComplete="off" autoCorrect="off" autoCapitalize="off" spellCheck={false}
                  value={item.values[field.key] ?? ""}
                  onChange={(event) => setValue(field.key, event.target.value)}
                  className={cx(input, "min-w-0")}
                />
                <UnitSwitch
                  label={bilingual(field)}
                  value={item.units[field.key]}
                  onChange={(unit) => set({ units: { ...item.units, [field.key]: unit } })}
                />
              </div>
            </div>
          ))}
        </div>
      )}

      {item.extras.length > 0 && (
        <div className="mt-3 space-y-2">
          {item.extras.map((extra, index) => (
            <div key={index} className="flex items-end gap-2">
              <label className="block min-w-0 flex-[2]">
                <span className="text-[12.5px] font-medium text-ink-2">{t("parts.extraName")}</span>
                <input
                  value={extra.label}
                  onChange={(event) => setExtra(index, { label: event.target.value })}
                  placeholder={t("parts.extraPlaceholder")}
                  className={input}
                />
              </label>
              <div className="min-w-0 flex-1">
                <span className="text-[12.5px] font-medium text-ink-2">{t("parts.value")}</span>
                <div className="flex gap-1.5">
                  <input
                    autoComplete="off" autoCorrect="off" autoCapitalize="off" spellCheck={false}
                    value={extra.value}
                    onChange={(event) => setExtra(index, { value: event.target.value })}
                    aria-label={t("parts.value")}
                    className={cx(input, "min-w-0")}
                  />
                  <UnitSwitch label={extra.label} value={extra.unit} onChange={(unit) => setExtra(index, { unit })} />
                </div>
              </div>
              <button
                type="button"
                onClick={() => set({ extras: item.extras.filter((_, i) => i !== index) })}
                aria-label={t("parts.remove")}
                className="mb-1 flex h-9 w-9 shrink-0 items-center justify-center rounded-full text-muted hover:bg-card-2"
              >
                <X size={16} />
              </button>
            </div>
          ))}
        </div>
      )}

      <div className="mt-3 flex flex-wrap items-end gap-3">
        <button
          type="button"
          onClick={() => set({ extras: [...item.extras, { label: "", value: "", unit: "in" }] })}
          className="flex h-9 items-center gap-1.5 rounded-full bg-card-2 px-3 text-[13px] font-medium text-ink-2"
        >
          <Plus size={14} />
          {t("parts.addExtra")}
        </button>
        <label className="block min-w-[12rem] flex-1">
          <span className="text-[12.5px] font-medium text-ink-2">{t("parts.note")}</span>
          <input
            value={item.note}
            onChange={(event) => set({ note: event.target.value })}
            placeholder={t("parts.notePlaceholder")}
            className={input}
          />
        </label>
      </div>
    </div>
  );
}

/**
 * Type a measurement once and put it on several parts (e.g. waist and hip on
 * the suit, salwar and pant). Boxes left empty change nothing.
 */
function FillTogether({ items, catalog, onApply, onCancel }) {
  const { t, locale } = useI18n();
  const withFields = items.filter((item) => findPart(catalog, item.part).fields.length > 0);
  const [chosen, setChosen] = useState(() => withFields.map((item) => item.uid));
  const [values, setValues] = useState({});
  const [units, setUnits] = useState({});

  // Two parts of the same kind get a number: "Pant 1", "Pant 2".
  const nameOf = (item) => {
    const name = partName(findPart(catalog, item.part), locale);
    const same = withFields.filter((other) => other.part === item.part);
    return same.length > 1 ? `${name} ${same.indexOf(item) + 1}` : name;
  };

  // Every measurement of the chosen parts; the ones on most parts first.
  const fields = [];
  for (const item of withFields.filter((it) => chosen.includes(it.uid))) {
    for (const field of findPart(catalog, item.part).fields) {
      const known = fields.find((f) => f.key === field.key);
      if (known) known.on.push(item);
      else fields.push({ ...field, on: [item] });
    }
  }
  // Length comes last: it usually differs from part to part.
  fields.sort((a, b) => (a.key === "length") - (b.key === "length") || b.on.length - a.on.length);
  const typed = fields.filter((field) => (values[field.key] || "").trim());

  const apply = () =>
    onApply(
      items.map((item) => {
        const mine = typed.filter((field) => field.on.includes(item));
        if (mine.length === 0) return item;
        return {
          ...item,
          values: { ...item.values, ...Object.fromEntries(mine.map((f) => [f.key, values[f.key].trim()])) },
          units: { ...item.units, ...Object.fromEntries(mine.map((f) => [f.key, units[f.key] || "in"])) },
        };
      })
    );

  return (
    <div className="rounded-2xl border border-accent/40 bg-card-2 p-4">
      <p className="text-[15px] font-semibold text-ink">{t("parts.together")}</p>
      <p className="mt-0.5 text-[13px] text-muted">{t("parts.togetherHelp")}</p>
      <div className="mt-3 flex flex-wrap gap-2">
        {withFields.map((item) => {
          const on = chosen.includes(item.uid);
          return (
            <button
              key={item.uid}
              type="button"
              aria-pressed={on}
              onClick={() => setChosen(on ? chosen.filter((uid) => uid !== item.uid) : [...chosen, item.uid])}
              className={cx(
                "flex h-11 items-center gap-1.5 rounded-full pl-2 pr-3.5 text-sm transition",
                on ? "bg-accent font-medium text-white" : "bg-card text-ink-2"
              )}
            >
              <PartArt part={item.part} className="h-8 w-7" />
              {nameOf(item)}
            </button>
          );
        })}
      </div>
      <div className="mt-4 grid gap-x-3 gap-y-3 sm:grid-cols-2">
        {fields.map((field) => (
          <div key={field.key} className="min-w-0">
            <label htmlFor={`together-${field.key}`} className="block text-[12.5px] font-medium text-ink-2">
              {bilingual(field)}
            </label>
            <div className="flex gap-1.5">
              <input
                id={`together-${field.key}`}
                autoComplete="off" autoCorrect="off" autoCapitalize="off" spellCheck={false}
                value={values[field.key] ?? ""}
                onChange={(event) => setValues({ ...values, [field.key]: event.target.value })}
                className={cx(input, "min-w-0")}
              />
              <UnitSwitch
                label={bilingual(field)}
                value={units[field.key]}
                onChange={(unit) => setUnits({ ...units, [field.key]: unit })}
              />
            </div>
            <p className="mt-0.5 text-xs text-muted">{field.on.map(nameOf).join(", ")}</p>
          </div>
        ))}
      </div>
      <div className="mt-4 flex gap-2">
        <Button onClick={apply} disabled={typed.length === 0}>
          <Check size={16} />
          {t("parts.togetherApply")}
        </Button>
        <Button variant="ghost" onClick={onCancel}>
          {t("common.cancel")}
        </Button>
      </div>
    </div>
  );
}

/**
 * The parts of an order, each with its measurement card.
 * A new part starts from the customer's last measurements for that part.
 */
export function PartsEditor({ items, onChange, customerId }) {
  const { t, locale } = useI18n();
  const { catalog, error, reload, loading } = usePartsCatalogState();
  const { sets } = useCustomerMeasurements(customerId);
  const [picking, setPicking] = useState(items.length === 0);
  const lastFor = (key) => sets.find((set) => set.part === key) || null;

  const [picked, setPicked] = useState([]); // parts ticked in the picker
  const [together, setTogether] = useState(false);
  const canFillTogether =
    items.filter((item) => catalog && findPart(catalog, item.part).fields.length > 0).length > 1;

  const addPicked = () => {
    onChange([...items, ...picked.map((key) => newItem(key, lastFor(key)))]);
    setPicked([]);
    setPicking(false);
  };

  if (!catalog) {
    if (!error) return <p className="text-sm text-muted">{t("common.loading")}</p>;
    return (
      <div className="rounded-2xl bg-danger-soft p-3 text-sm text-danger">
        <p>{error.status === 404 ? t("parts.notOnServer") : t("parts.loadFailed")}</p>
        <button type="button" onClick={() => reload()} disabled={loading} className="mt-2 font-semibold underline underline-offset-2">
          {t("common.retry")}
        </button>
      </div>
    );
  }

  return (
    <div className="space-y-3">
      {canFillTogether &&
        (together ? (
          <FillTogether
            items={items}
            catalog={catalog}
            onCancel={() => setTogether(false)}
            onApply={(next) => {
              onChange(next);
              setTogether(false);
            }}
          />
        ) : (
          <Button variant="secondary" onClick={() => setTogether(true)}>
            <Layers size={16} />
            {t("parts.together")}
          </Button>
        ))}
      {items.map((item, index) => (
        <PartCard
          key={item.uid}
          item={item}
          part={findPart(catalog, item.part)}
          last={lastFor(item.part)}
          onChange={(next) => onChange(items.map((it, i) => (i === index ? next : it)))}
          onRemove={() => onChange(items.filter((_, i) => i !== index))}
        />
      ))}

      {picking ? (
        <div className="rounded-2xl bg-card-2 p-3">
          <p className="mb-2 text-[13px] font-medium text-ink-2">{t("parts.whichParts")}</p>
          <div className="grid grid-cols-3 gap-2 sm:grid-cols-4 lg:grid-cols-6">
            {catalog.parts.map((part) => (
              <button
                key={part.key}
                type="button"
                aria-pressed={picked.includes(part.key)}
                onClick={() =>
                  setPicked(picked.includes(part.key) ? picked.filter((k) => k !== part.key) : [...picked, part.key])
                }
                className={cx(
                  "group relative flex flex-col items-center gap-1 rounded-2xl px-1.5 pb-2 pt-2.5 text-center text-[13px] font-medium leading-tight text-ink transition hover:bg-accent-soft focus-visible:outline-2 focus-visible:outline-accent",
                  picked.includes(part.key) ? "bg-accent-soft ring-2 ring-accent" : "bg-card"
                )}
              >
                {picked.includes(part.key) && (
                  <span className="absolute left-1.5 top-1.5 flex h-5 w-5 items-center justify-center rounded-full bg-accent text-white">
                    <Check size={13} />
                  </span>
                )}
                <PartArt part={part.key} className="h-16 w-14" />
                {partName(part, locale)}
                {lastFor(part.key) && (
                  <span className="absolute right-1.5 top-1.5 text-teal-ink" title={t("parts.hasOld")}>
                    <History size={14} aria-label={t("parts.hasOld")} />
                  </span>
                )}
              </button>
            ))}
          </div>
          <div className="mt-3 flex flex-wrap items-center gap-2">
            <Button onClick={addPicked} disabled={picked.length === 0}>
              <Plus size={16} />
              {picked.length > 1 ? t("parts.addMany", { count: picked.length }) : t("parts.add")}
            </Button>
            {items.length > 0 && (
              <Button
                variant="ghost"
                onClick={() => {
                  setPicked([]);
                  setPicking(false);
                }}
              >
                {t("common.cancel")}
              </Button>
            )}
          </div>
          {sets.length > 0 && <p className="mt-2 text-xs text-muted">{t("parts.oldHelp")}</p>}
        </div>
      ) : (
        <Button variant="secondary" onClick={() => setPicking(true)}>
          <Plus size={16} />
          {t("parts.add")}
        </Button>
      )}
    </div>
  );
}

/** One measurement set, read-only: "Length / लंबाई  40 in". */
export function MeasurementList({ part, unit, units = {}, values = {}, extras = [], className }) {
  const { t } = useI18n();
  const known = new Set(part.fields.map((field) => field.key));
  const unitFor = (key) => units[key] || unit || "in";
  const rows = [
    ...part.fields
      .filter((field) => values[field.key])
      .map((field) => [field.key, bilingual(field), values[field.key], unitFor(field.key)]),
    ...Object.entries(values)
      .filter(([key]) => !known.has(key))
      .map(([key, value]) => [key, key, value, unitFor(key)]),
    ...extras.map((extra, index) => [`x${index}`, extra.label, extra.value, extra.unit || unit || "in"]),
  ];
  if (rows.length === 0) return <p className={cx("text-sm text-muted", className)}>{t("parts.noMeasurements")}</p>;
  return (
    <dl className={cx("grid grid-cols-1 gap-x-6 sm:grid-cols-2", className)}>
      {rows.map(([key, label, value, rowUnit]) => (
        <div key={key} className="flex items-baseline justify-between gap-3 border-b border-dashed border-line py-1.5">
          <dt className="min-w-0 text-[13.5px] text-ink-2">{label}</dt>
          <dd className="shrink-0 text-[15px] font-semibold tabular-nums text-ink">
            {value} <span className="text-xs font-normal text-muted">{t(`parts.unitShort.${rowUnit}`)}</span>
          </dd>
        </div>
      ))}
    </dl>
  );
}

/** The parts of an order with their measurements, read-only (order page, my work). */
export function PartsView({ items, onlyId = null, className }) {
  const { t, locale } = useI18n();
  const catalog = usePartsCatalog();
  const shown = onlyId ? items.filter((item) => item.id === onlyId) : items;
  if (shown.length === 0) return null;
  return (
    <div className={cx("space-y-3", className)}>
      {shown.map((item) => {
        const part = findPart(catalog, item.part);
        return (
          <div key={item.id} className="rounded-xl bg-card-2 px-3 py-2.5">
            <p className="flex items-center gap-2 text-[15px] font-semibold text-ink">
              <PartArt part={item.part} className="h-11 w-9 shrink-0" />
              {partName(part, locale)}
            </p>
            {(part.fields.length > 0 || Object.keys(item.values || {}).length > 0 || item.extras?.length > 0) && (
              <MeasurementList part={part} unit={item.unit} units={item.units} values={item.values} extras={item.extras} className="mt-1" />
            )}
            {item.note && <p className="mt-1.5 text-sm text-ink-2">📝 {item.note}</p>}
          </div>
        );
      })}
    </div>
  );
}

/** "Suit · Salwar" */
export function usePartNames() {
  const { locale } = useI18n();
  const catalog = usePartsCatalog();
  return (items = []) => items.map((item) => partName(findPart(catalog, item.part), locale)).join(" · ");
}

/** The order page's "Parts & measurements": read, or change them right here. */
export function OrderParts({ order, canEdit }) {
  const { t, tError } = useI18n();
  const [draft, setDraft] = useState(null); // form items while changing them
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const items = order.items || [];

  const save = async () => {
    setBusy(true);
    setError("");
    try {
      await updateOrder(order.id, { items: itemsToPayload(draft) });
      setDraft(null);
    } catch (err) {
      setError(tError(err));
    } finally {
      setBusy(false);
    }
  };

  if (draft) {
    return (
      <div className="space-y-3 py-3">
        <PartsEditor items={draft} customerId={order.customer_id} onChange={setDraft} />
        {error && <p className="text-sm text-danger">{error}</p>}
        <div className="flex gap-2 border-t border-line pt-3">
          <Button onClick={save} disabled={busy}>
            {busy ? <LoaderCircle size={16} className="animate-spin" /> : <Check size={16} />}
            {t("common.save")}
          </Button>
          <Button variant="ghost" onClick={() => setDraft(null)} disabled={busy}>
            {t("common.cancel")}
          </Button>
        </div>
      </div>
    );
  }

  return (
    <div className="space-y-3 py-3">
      {items.length > 0 ? (
        <PartsView items={items} />
      ) : (
        <p className="text-sm text-muted">{t("parts.none")}</p>
      )}
      {canEdit && (
        <Button variant="secondary" size="sm" onClick={() => setDraft(itemsToForm(items))}>
          {items.length > 0 ? <Pencil size={15} /> : <Plus size={15} />}
          {items.length > 0 ? t("parts.edit") : t("parts.add")}
        </Button>
      )}
    </div>
  );
}

function MeasurementSet({ set, part, onDelete }) {
  const { t, locale } = useI18n();
  return (
    <div className="rounded-xl bg-card-2 px-3 py-2.5">
      <p className="flex flex-wrap items-center gap-x-2 text-xs text-muted">
        <span className="font-semibold text-ink-2">{formatDate(set.taken_on, locale)}</span>
        {set.order_number && <span>· {t("parts.fromOrder", { number: set.order_number })}</span>}
        {set.taken_by_name && <span>· {t("parts.takenBy", { name: set.taken_by_name })}</span>}
        {onDelete && (
          <button
            type="button"
            onClick={onDelete}
            aria-label={t("parts.deleteSet")}
            title={t("parts.deleteSet")}
            className="ml-auto flex h-7 w-7 items-center justify-center rounded-full hover:bg-danger-soft hover:text-danger"
          >
            <Trash2 size={14} />
          </button>
        )}
      </p>
      <MeasurementList part={part} unit={set.unit} units={set.units} values={set.values} extras={set.extras} className="mt-1" />
      {set.note && <p className="mt-1.5 text-sm text-ink-2">📝 {set.note}</p>}
    </div>
  );
}

/** The customer page: her newest measurements for each part, and the older ones. */
export function CustomerMeasurements({ customerId }) {
  const { t, locale, tError } = useI18n();
  const catalog = usePartsCatalog();
  const { sets, reload } = useCustomerMeasurements(customerId);
  const [open, setOpen] = useState(null); // part whose older sets are shown
  const [deleting, setDeleting] = useState(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  const byPart = [];
  for (const set of sets) {
    const group = byPart.find((g) => g.part === set.part);
    if (group) group.sets.push(set);
    else byPart.push({ part: set.part, sets: [set] });
  }

  const remove = async () => {
    setBusy(true);
    setError("");
    try {
      await deleteMeasurements(deleting.id);
      await reload();
      setDeleting(null);
    } catch (err) {
      setError(tError(err));
    } finally {
      setBusy(false);
    }
  };

  return (
    <section>
      <SectionTitle title={t("parts.customerTitle")} help={t("parts.customerHelp")} />
      <div className="mx-4 space-y-3 md:mx-0">
        {byPart.length === 0 && (
          <p className="rounded-2xl border border-dashed border-line px-4 py-5 text-center text-sm text-muted">
            {t("parts.customerNone")}
          </p>
        )}
        {byPart.map(({ part: key, sets: partSets }) => {
          const part = findPart(catalog, key);
          const showOld = open === key;
          return (
            <div key={key} className="rounded-2xl border border-line bg-card p-4">
              <p className="mb-2 flex items-center gap-2 text-[15px] font-semibold text-ink">
                <PartArt part={key} animate className="h-12 w-10 shrink-0" />
                {partName(part, locale)}
              </p>
              <div className="space-y-2">
                {(showOld ? partSets : partSets.slice(0, 1)).map((set) => (
                  <MeasurementSet key={set.id} set={set} part={part} onDelete={() => setDeleting(set)} />
                ))}
              </div>
              {partSets.length > 1 && (
                <button
                  type="button"
                  onClick={() => setOpen(showOld ? null : key)}
                  className="mt-2 flex items-center gap-1.5 text-[13px] font-medium text-accent-ink"
                >
                  <History size={14} />
                  {showOld ? t("parts.hideOld") : t("parts.showOld", { count: partSets.length - 1 })}
                </button>
              )}
            </div>
          );
        })}
      </div>
      <ConfirmDialog
        open={Boolean(deleting)}
        title={t("parts.deleteSet")}
        body={error || t("parts.deleteHelp")}
        confirmLabel={t("common.delete")}
        busy={busy}
        onConfirm={remove}
        onCancel={() => {
          setDeleting(null);
          setError("");
        }}
      />
    </section>
  );
}
