"use client";

import { useEffect, useState } from "react";
import { Copy, LoaderCircle, Save } from "lucide-react";
import { getEmployees, getSalaries, saveSalaries } from "../lib/api";
import { useI18n } from "../lib/i18n";
import { amount, formatMoney, formatMonth, shiftMonth } from "../lib/orders";
import { showToast } from "../lib/toast";
import { Button, Card, EmployeeAvatar, Notice, Spinner } from "./ui";

const toValues = (entries) =>
  Object.fromEntries(entries.map((entry) => [entry.employee_id, String(entry.amount)]));

/**
 * Owner: each person's salary for one month. Reports { month, total } through
 * `onSaved` (on load and on save), so the page can show profit.
 */
export function SalaryCard({ month, onSaved }) {
  const { t, locale, tError } = useI18n();
  const [people, setPeople] = useState(null);
  const [values, setValues] = useState({}); // { employeeId: "12000" }
  const [saved, setSaved] = useState({}); // what's on the server
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  // Mounted once per month (the page passes key={month}).
  useEffect(() => {
    let cancelled = false;
    Promise.all([getEmployees(), getSalaries(month)])
      .then(([team, salaries]) => {
        if (cancelled) return;
        const paid = toValues(salaries.entries);
        // Everyone working now, plus anyone who left but was paid this month.
        setPeople(team.filter((person) => person.active || paid[person.id]));
        setValues(paid);
        setSaved(paid);
        onSaved?.({ month, total: salaries.total });
      })
      .catch((err) => !cancelled && setError(tError(err)));
    return () => {
      cancelled = true;
    };
  }, [month, onSaved, tError]);

  const copyLastMonth = async () => {
    setBusy(true);
    setError("");
    try {
      const last = await getSalaries(shiftMonth(month, -1));
      if (!last.entries.length) setError(t("salary.noLastMonth"));
      else setValues((current) => ({ ...current, ...toValues(last.entries) }));
    } catch (err) {
      setError(tError(err));
    } finally {
      setBusy(false);
    }
  };

  const save = async () => {
    setBusy(true);
    setError("");
    try {
      const entries = Object.entries(values)
        .map(([id, value]) => ({ employee_id: Number(id), amount: amount(value) ?? 0 }))
        .filter((entry) => entry.amount > 0);
      const result = await saveSalaries(month, entries);
      const paid = toValues(result.entries);
      setValues(paid);
      setSaved(paid);
      onSaved?.({ month, total: result.total });
      showToast({ title: t("salary.saved", { month: formatMonth(month, locale) }) });
    } catch (err) {
      setError(tError(err));
    } finally {
      setBusy(false);
    }
  };

  const total = Object.values(values).reduce((sum, value) => sum + (amount(value) ?? 0), 0);
  const changed = JSON.stringify(values) !== JSON.stringify(saved);

  return (
    <Card className="mx-4 overflow-hidden md:mx-0">
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-line px-4 py-3 md:px-5">
        <div>
          <h2 className="font-semibold text-ink">{t("salary.title", { month: formatMonth(month, locale) })}</h2>
          <p className="text-sm text-muted">{t("salary.help")}</p>
        </div>
        <Button variant="secondary" size="sm" onClick={copyLastMonth} disabled={busy || !people}>
          <Copy size={15} />
          {t("salary.copyLast")}
        </Button>
      </div>

      {!people && !error ? (
        <Spinner />
      ) : (
        <ul className="divide-y divide-line">
          {(people || []).map((person) => (
            <li key={person.id} className="flex items-center gap-3 px-4 py-2.5 md:px-5">
              <EmployeeAvatar employee={person} size={34} />
              <span className="min-w-0 flex-1">
                <span className="block truncate text-[15px] font-medium text-ink">{person.name}</span>
                <span className="block text-xs text-muted">{t(`role.${person.role}`)}</span>
              </span>
              <label className="flex items-center gap-1.5">
                <span className="text-sm text-muted">₹</span>
                <input
                  inputMode="decimal"
                  aria-label={t("salary.forPerson", { name: person.name })}
                  value={values[person.id] ?? ""}
                  onChange={(event) => setValues((current) => ({ ...current, [person.id]: event.target.value }))}
                  placeholder="0"
                  className="h-10 w-28 rounded-xl border border-line bg-card px-3 text-right text-[16px] font-semibold outline-none focus:border-accent md:text-sm"
                />
              </label>
            </li>
          ))}
        </ul>
      )}

      <div className="space-y-3 border-t border-line px-4 py-3 md:px-5">
        {error && <Notice tone="error">{error}</Notice>}
        <div className="flex items-center justify-between gap-3">
          <span className="text-[15px] font-semibold text-ink">
            {t("salary.total")}: {formatMoney(total, locale)}
          </span>
          <Button onClick={save} disabled={busy || !changed}>
            {busy ? <LoaderCircle size={16} className="animate-spin" /> : <Save size={16} />}
            {t("common.save")}
          </Button>
        </div>
      </div>
    </Card>
  );
}
