"use client";

import { useState } from "react";
import { LoaderCircle, Plus, Ruler, Trash2, X } from "lucide-react";
import AppShell from "../../components/AppShell";
import { Button, Card, ConfirmDialog, ErrorBox, Notice, PageHeading, SectionTitle, Spinner, cx } from "../../components/ui";
import { bilingual, partName } from "../../components/Parts";
import PartArt from "../../components/PartArt";
import { getParts, saveParts } from "../../lib/api";
import { useI18n } from "../../lib/i18n";
import { useResource } from "../../lib/useResource";

const inputClass =
  "mt-1.5 h-11 w-full rounded-xl border border-line bg-card px-3.5 text-[16px] text-ink outline-none focus:border-accent focus:ring-2 focus:ring-accent/15 md:text-sm";

function slug(text) {
  return (
    text
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, "_")
      .replace(/^_+|_+$/g, "")
      .slice(0, 30) || "x"
  );
}

function uniqueKey(base, taken) {
  let key = base;
  for (let n = 2; taken.has(key); n += 1) key = `${base}_${n}`;
  return key;
}

const plain = ({ key, en, hi }) => ({ key, en, hi: hi || "" });

/** What the owner has added, as the server keeps it: { custom, extra }. */
function ownSettings(catalog) {
  const custom = catalog.parts
    .filter((part) => !part.builtin)
    .map((part) => ({ ...plain(part), fields: part.fields.filter((f) => !f.extra).map(plain) }));
  const extra = {};
  for (const part of catalog.parts) {
    const added = part.fields.filter((f) => f.extra).map(plain);
    if (added.length) extra[part.key] = added;
  }
  return { custom, extra };
}

function NamePair({ en, hi, onChange, enLabel, hiLabel }) {
  return (
    <div className="grid gap-3 sm:grid-cols-2">
      <label className="block">
        <span className="text-[13px] font-medium text-ink-2">{enLabel}</span>
        <input value={en} onChange={(e) => onChange({ en: e.target.value, hi })} className={inputClass} />
      </label>
      <label className="block">
        <span className="text-[13px] font-medium text-ink-2">{hiLabel}</span>
        <input value={hi} onChange={(e) => onChange({ en, hi: e.target.value })} className={inputClass} />
      </label>
    </div>
  );
}

/** A new part: its name, and its measurements (from the usual list, or new ones). */
function NewPart({ catalog, busy, onSave, onCancel }) {
  const { t } = useI18n();
  const [name, setName] = useState({ en: "", hi: "" });
  const [chosen, setChosen] = useState([]); // keys from the usual list
  const [own, setOwn] = useState([]); // [{ en, hi }]
  const [error, setError] = useState("");

  const save = () => {
    if (!name.en.trim()) {
      setError(t("partsSet.needName"));
      return;
    }
    const taken = new Set(catalog.parts.map((part) => part.key));
    const fields = catalog.measurements.filter((m) => chosen.includes(m.key)).map(plain);
    const fieldKeys = new Set(catalog.measurements.map((m) => m.key));
    for (const field of own) {
      if (!field.en.trim()) continue;
      const key = uniqueKey(slug(field.en), fieldKeys);
      fieldKeys.add(key);
      fields.push({ key, en: field.en.trim(), hi: field.hi.trim() });
    }
    onSave({ key: uniqueKey(`c_${slug(name.en)}`, taken), en: name.en.trim(), hi: name.hi.trim(), fields });
  };

  return (
    <Card className="mx-4 space-y-4 p-4 md:mx-0 md:p-5">
      <NamePair {...name} onChange={setName} enLabel={t("partsSet.nameEn")} hiLabel={t("partsSet.nameHi")} />
      <div>
        <p className="text-[13px] font-medium text-ink-2">{t("partsSet.pickMeasurements")}</p>
        <div className="mt-1.5 flex flex-wrap gap-2">
          {catalog.measurements.map((m) => {
            const on = chosen.includes(m.key);
            return (
              <button
                key={m.key}
                type="button"
                aria-pressed={on}
                onClick={() => setChosen(on ? chosen.filter((k) => k !== m.key) : [...chosen, m.key])}
                className={cx("h-9 rounded-full px-3 text-sm transition", on ? "bg-accent font-medium text-white" : "bg-card-2 text-ink-2")}
              >
                {bilingual(m)}
              </button>
            );
          })}
        </div>
      </div>
      {own.map((field, index) => (
        <div key={index} className="flex items-end gap-2">
          <div className="flex-1">
            <NamePair
              {...field}
              onChange={(next) => setOwn(own.map((f, i) => (i === index ? next : f)))}
              enLabel={t("partsSet.measureEn")}
              hiLabel={t("partsSet.measureHi")}
            />
          </div>
          <button
            type="button"
            onClick={() => setOwn(own.filter((_, i) => i !== index))}
            aria-label={t("parts.remove")}
            className="mb-1 flex h-9 w-9 items-center justify-center rounded-full text-muted hover:bg-card-2"
          >
            <X size={16} />
          </button>
        </div>
      ))}
      <button
        type="button"
        onClick={() => setOwn([...own, { en: "", hi: "" }])}
        className="flex h-9 items-center gap-1.5 rounded-full bg-card-2 px-3 text-[13px] font-medium text-ink-2"
      >
        <Plus size={14} />
        {t("partsSet.newMeasurement")}
      </button>
      {error && <Notice tone="error">{error}</Notice>}
      <div className="flex gap-2">
        <Button onClick={save} disabled={busy}>
          {busy ? <LoaderCircle size={16} className="animate-spin" /> : <Plus size={16} />}
          {t("partsSet.savePart")}
        </Button>
        <Button variant="ghost" onClick={onCancel}>
          {t("common.cancel")}
        </Button>
      </div>
    </Card>
  );
}

/** One more measurement on any part (e.g. "Slit / चाक" on the suit). */
function NewMeasurement({ catalog, busy, onSave }) {
  const { t, locale } = useI18n();
  const [partKey, setPartKey] = useState(catalog.parts[0]?.key || "");
  const [name, setName] = useState({ en: "", hi: "" });

  const save = () => {
    const part = catalog.parts.find((p) => p.key === partKey);
    if (!part || !name.en.trim()) return;
    const taken = new Set(part.fields.map((f) => f.key));
    const standard = catalog.measurements.find((m) => m.key === slug(name.en));
    const key = standard && !taken.has(standard.key) ? standard.key : uniqueKey(slug(name.en), taken);
    onSave(partKey, { key, en: name.en.trim(), hi: name.hi.trim() });
    setName({ en: "", hi: "" });
  };

  return (
    <Card className="mx-4 space-y-3 p-4 md:mx-0 md:p-5">
      <label className="block">
        <span className="text-[13px] font-medium text-ink-2">{t("partsSet.onPart")}</span>
        <select value={partKey} onChange={(e) => setPartKey(e.target.value)} className={inputClass}>
          {catalog.parts.map((part) => (
            <option key={part.key} value={part.key}>
              {partName(part, locale)}
            </option>
          ))}
        </select>
      </label>
      <NamePair {...name} onChange={setName} enLabel={t("partsSet.measureEn")} hiLabel={t("partsSet.measureHi")} />
      <Button onClick={save} disabled={busy || !name.en.trim()}>
        {busy ? <LoaderCircle size={16} className="animate-spin" /> : <Plus size={16} />}
        {t("partsSet.addMeasurement")}
      </Button>
    </Card>
  );
}

export default function PartsSettingsPage() {
  const { t, locale, tError } = useI18n();
  const { data: catalog, setData, error, reload } = useResource(getParts, true, "parts");
  const [adding, setAdding] = useState(false);
  const [removing, setRemoving] = useState(null); // custom part to delete
  const [busy, setBusy] = useState(false);
  const [saveError, setSaveError] = useState("");

  const save = async (change) => {
    setBusy(true);
    setSaveError("");
    try {
      const next = change(ownSettings(catalog));
      setData(await saveParts(next));
      return true;
    } catch (err) {
      setSaveError(tError(err));
      return false;
    } finally {
      setBusy(false);
    }
  };

  const custom = catalog ? catalog.parts.filter((part) => !part.builtin) : [];
  const withExtras = catalog ? catalog.parts.filter((part) => part.fields.some((f) => f.extra)) : [];

  return (
    <AppShell title={t("partsSet.title")} subtitle={t("partsSet.subtitle")} back="/settings" feature="boutiqueSettings" hideTabs>
      <div className="mx-auto max-w-3xl space-y-5 pb-10">
        <PageHeading
          eyebrow={t("nav.management")}
          title={t("partsSet.title")}
          subtitle={t("partsSet.subtitle")}
          actions={
            catalog &&
            !adding && (
              <Button onClick={() => setAdding(true)}>
                <Plus size={17} />
                {t("partsSet.addPart")}
              </Button>
            )
          }
        />
        <ErrorBox error={error} onRetry={reload} className="mx-4 md:mx-0" />
        {saveError && (
          <Notice tone="error" className="mx-4 md:mx-0">
            {saveError}
          </Notice>
        )}
        {!catalog ? (
          !error && <Spinner />
        ) : (
          <>
            {adding && (
              <NewPart
                catalog={catalog}
                busy={busy}
                onCancel={() => setAdding(false)}
                onSave={async (part) => {
                  if (await save((own) => ({ ...own, custom: [...own.custom, part] }))) setAdding(false);
                }}
              />
            )}

            <section>
              <SectionTitle title={t("partsSet.yourParts")} help={t("partsSet.yourPartsHelp")} />
              <Card className="mx-4 divide-y divide-line overflow-hidden md:mx-0">
                {custom.length === 0 && <p className="px-4 py-4 text-sm text-muted">{t("partsSet.noneYet")}</p>}
                {custom.map((part) => (
                  <div key={part.key} className="flex items-start gap-3 px-4 py-3">
                    <Ruler size={17} className="mt-0.5 shrink-0 text-accent-ink" />
                    <div className="min-w-0 flex-1">
                      <p className="text-[15px] font-semibold text-ink">
                        {part.en}
                        {part.hi && <span className="ml-1.5 font-normal text-muted">{part.hi}</span>}
                      </p>
                      <p className="text-sm text-muted">
                        {part.fields.length ? part.fields.map(bilingual).join(", ") : t("partsSet.noMeasurements")}
                      </p>
                    </div>
                    <button
                      type="button"
                      onClick={() => setRemoving(part)}
                      aria-label={t("parts.remove")}
                      className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full text-muted hover:bg-danger-soft hover:text-danger"
                    >
                      <Trash2 size={16} />
                    </button>
                  </div>
                ))}
              </Card>
            </section>

            <section>
              <SectionTitle title={t("partsSet.extraTitle")} help={t("partsSet.extraHelp")} />
              <NewMeasurement
                catalog={catalog}
                busy={busy}
                onSave={(key, field) =>
                  save((own) => ({ ...own, extra: { ...own.extra, [key]: [...(own.extra[key] || []), field] } }))
                }
              />
              {withExtras.length > 0 && (
                <Card className="mx-4 mt-3 divide-y divide-line overflow-hidden md:mx-0">
                  {withExtras.map((part) => (
                    <div key={part.key} className="px-4 py-3">
                      <p className="text-[14px] font-semibold text-ink">{partName(part, locale)}</p>
                      <div className="mt-1.5 flex flex-wrap gap-2">
                        {part.fields
                          .filter((f) => f.extra)
                          .map((field) => (
                            <span key={field.key} className="flex h-8 items-center gap-1 rounded-full bg-card-2 pl-3 pr-1 text-sm text-ink-2">
                              {bilingual(field)}
                              <button
                                type="button"
                                disabled={busy}
                                aria-label={t("parts.remove")}
                                onClick={() =>
                                  save((own) => ({
                                    ...own,
                                    extra: { ...own.extra, [part.key]: own.extra[part.key].filter((f) => f.key !== field.key) },
                                  }))
                                }
                                className="flex h-6 w-6 items-center justify-center rounded-full hover:bg-card"
                              >
                                <X size={13} />
                              </button>
                            </span>
                          ))}
                      </div>
                    </div>
                  ))}
                </Card>
              )}
            </section>

            <section>
              <SectionTitle title={t("partsSet.builtIn")} help={t("partsSet.builtInHelp")} />
              <Card className="mx-4 divide-y divide-line overflow-hidden md:mx-0">
                {catalog.parts
                  .filter((part) => part.builtin)
                  .map((part) => (
                    <div key={part.key} className="group flex items-start gap-3 px-4 py-3">
                      <PartArt part={part.key} className="h-12 w-10 shrink-0" />
                      <div className="min-w-0">
                        <p className="text-[14px] font-semibold text-ink">{partName(part, locale)}</p>
                        <p className="text-sm text-muted">
                          {part.fields.length ? part.fields.map(bilingual).join(", ") : t("partsSet.noMeasurements")}
                        </p>
                      </div>
                    </div>
                  ))}
              </Card>
            </section>
          </>
        )}
      </div>
      <ConfirmDialog
        open={Boolean(removing)}
        title={t("partsSet.removeTitle", { name: removing?.en || "" })}
        body={t("partsSet.removeHelp")}
        confirmLabel={t("common.delete")}
        busy={busy}
        onConfirm={async () => {
          const key = removing.key;
          await save((own) => {
            const extra = { ...own.extra };
            delete extra[key];
            return { custom: own.custom.filter((p) => p.key !== key), extra };
          });
          setRemoving(null);
        }}
        onCancel={() => setRemoving(null)}
      />
    </AppShell>
  );
}
