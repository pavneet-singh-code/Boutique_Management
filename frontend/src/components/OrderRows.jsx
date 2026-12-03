"use client";

import Link from "next/link";
import { ImageOff } from "lucide-react";
import { orderPath } from "../lib/api";
import { useI18n } from "../lib/i18n";
import { clean, displayName, formatDate } from "../lib/orders";
import { coverPhoto } from "../lib/photos";
import { StageChip } from "./Work";
import { cx } from "./ui";

/** A suit's photo, or an empty tile when it has none. */
export function SuitThumb({ order, size = "h-14 w-14" }) {
  const photo = coverPhoto(order.photos);
  if (!photo) {
    return (
      <span className={cx("flex shrink-0 items-center justify-center rounded-xl bg-card-2 text-muted", size)}>
        <ImageOff size={18} />
      </span>
    );
  }
  return (
    // eslint-disable-next-line @next/next/no-img-element
    <img src={photo.thumb_url} alt="" loading="lazy" className={cx("shrink-0 rounded-xl object-cover", size)} />
  );
}

/**
 * One suit in a short list: photo, number, customer, design and stage.
 * `extra` goes under the design (e.g. what's missing), `action` on the right.
 */
export function OrderMiniRow({ order, extra, action }) {
  const { t, locale } = useI18n();
  return (
    <li className="flex items-center gap-3 px-4 py-3">
      <Link href={orderPath(order)} className="flex min-w-0 flex-1 items-center gap-3">
        <SuitThumb order={order} />
        <span className="min-w-0 flex-1">
          <span className="flex flex-wrap items-center gap-x-2 gap-y-1">
            <span className="text-sm font-semibold text-accent-ink">
              #{clean(order.order_number) || order.id}
            </span>
            <StageChip status={order.status} step={order.current_step} />
            {order.deliver_date && (
              <span className="text-xs text-muted">
                {t("orders.delivery")}: {formatDate(order.deliver_date, locale)}
              </span>
            )}
          </span>
          <span className="block truncate text-[15px] font-medium text-ink">{displayName(order, t)}</span>
          <span className="block truncate text-sm text-muted">{clean(order.what_to_design) || "—"}</span>
          {extra}
        </span>
      </Link>
      {action && <span className="shrink-0">{action}</span>}
    </li>
  );
}
