"use client";

import { useMemo, useState } from "react";
import { Camera, CircleCheck, Pencil } from "lucide-react";
import AppShell from "../../../components/AppShell";
import { OrderMiniRow } from "../../../components/OrderRows";
import { Chip, EmptyState, ErrorBox, LinkButton, PageHeading, Spinner } from "../../../components/ui";
import { orderEditPath, orderPath } from "../../../lib/api";
import { useI18n } from "../../../lib/i18n";
import { ordersMissingDetails } from "../../../lib/orders";
import { useOrders } from "../../../lib/useOrders";

const FILTERS = ["all", "name", "phone", "photo"];

export default function MissingDetailsPage() {
  const { t } = useI18n();
  const { orders, ready, error, reload } = useOrders();
  const [filter, setFilter] = useState("all");

  const entries = useMemo(() => ordersMissingDetails(orders), [orders]);
  const counts = useMemo(
    () =>
      Object.fromEntries(
        FILTERS.map((key) => [key, key === "all" ? entries.length : entries.filter((e) => e.missing.includes(key)).length])
      ),
    [entries]
  );
  const visible = filter === "all" ? entries : entries.filter((e) => e.missing.includes(filter));

  return (
    <AppShell feature="editOrders" title={t("missing.title")} subtitle={t("missing.subtitle")} back="/dashboard">
      <PageHeading eyebrow={t("nav.ordersSection")} title={t("missing.title")} subtitle={t("missing.subtitle")} />
      <ErrorBox error={error} onRetry={() => reload()} className="my-4" />

      {!ready && !error ? (
        <Spinner />
      ) : ready ? (
        <>
          <div className="no-scrollbar flex gap-2 overflow-x-auto px-4 py-3 md:px-0">
            {FILTERS.map((key) => (
              <Chip key={key} active={filter === key} onClick={() => setFilter(key)}>
                {t(`missing.filter.${key}`)} · {counts[key]}
              </Chip>
            ))}
          </div>

          {visible.length === 0 ? (
            <EmptyState icon={CircleCheck} title={t("missing.allGood")} />
          ) : (
            <ul className="divide-y divide-line bg-card md:overflow-hidden md:rounded-2xl md:border md:border-line">
              {visible.map(({ order, missing }) => (
                <OrderMiniRow
                  key={order.id}
                  order={order}
                  extra={
                    <span className="mt-1 flex flex-wrap gap-1.5">
                      {missing.map((field) => (
                        <span
                          key={field}
                          className="rounded-full bg-warn-soft px-2 py-0.5 text-[11px] font-semibold text-warn-ink"
                        >
                          {t(`missing.no.${field}`)}
                        </span>
                      ))}
                    </span>
                  }
                  action={
                    missing.length === 1 && missing[0] === "photo" ? (
                      <LinkButton href={`${orderPath(order)}#photos`} variant="secondary" size="sm">
                        <Camera size={16} />
                        <span className="hidden sm:inline">{t("missing.addPhoto")}</span>
                      </LinkButton>
                    ) : (
                      <LinkButton href={orderEditPath(order)} variant="secondary" size="sm">
                        <Pencil size={16} />
                        <span className="hidden sm:inline">{t("common.edit")}</span>
                      </LinkButton>
                    )
                  }
                />
              ))}
            </ul>
          )}
        </>
      ) : null}
    </AppShell>
  );
}
