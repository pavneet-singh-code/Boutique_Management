"use client";

import { useEffect, useState } from "react";
import { HardDrive } from "lucide-react";
import { getStorageUsed } from "../lib/api";
import { useI18n } from "../lib/i18n";
import { cx } from "./ui";

function size(bytes) {
  if (bytes == null) return "—";
  if (bytes < 1024 * 1024) return `${Math.max(1, Math.round(bytes / 1024))} KB`;
  if (bytes < 1024 ** 3) return `${(bytes / 1024 ** 2).toFixed(1)} MB`;
  return `${(bytes / 1024 ** 3).toFixed(2)} GB`;
}

function Meter({ label, used, limit, detail }) {
  const share = limit ? Math.min(100, (used / limit) * 100) : null;
  return (
    <div>
      <div className="flex items-baseline justify-between gap-3 text-sm">
        <span className="font-medium text-ink">{label}</span>
        <span className="text-muted">{detail}</span>
      </div>
      {share != null && (
        <div className="mt-1.5 h-2 overflow-hidden rounded-full bg-card-2">
          <div
            className={cx("h-full rounded-full", share > 80 ? "bg-danger" : share > 50 ? "bg-warn" : "bg-accent")}
            style={{ width: `${Math.max(share, 1)}%` }}
          />
        </div>
      )}
    </div>
  );
}

/** Owner: how much of the free database (Neon) and photo (Cloudinary) plans is used. */
export default function StorageCard() {
  const { t, tError } = useI18n();
  const [data, setData] = useState(null);
  const [error, setError] = useState("");

  useEffect(() => {
    let cancelled = false;
    getStorageUsed()
      .then((result) => !cancelled && setData(result))
      .catch((err) => !cancelled && setError(tError(err)));
    return () => {
      cancelled = true;
    };
  }, [tError]);

  const db = data?.database;
  const cloud = data?.cloudinary;
  return (
    <div className="flex gap-4 px-4 py-3.5 md:px-5">
      <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full bg-card-2 text-ink-2">
        <HardDrive size={20} />
      </span>
      <div className="min-w-0 flex-1 space-y-3">
        <p className="text-[16px] text-ink">{t("storage.title")}</p>
        {error ? (
          <p className="text-[13.5px] text-danger">{error}</p>
        ) : !data ? (
          <p className="text-[13.5px] text-muted">{t("common.loading")}</p>
        ) : (
          <>
            <Meter
              label={t("storage.database")}
              used={db.bytes || 0}
              limit={db.limit_bytes}
              detail={db.limit_bytes ? t("storage.of", { used: size(db.bytes), limit: size(db.limit_bytes) }) : size(db.bytes)}
            />
            {cloud ? (
              <>
                <Meter
                  label={t("storage.photos")}
                  used={cloud.credits_used || 0}
                  limit={cloud.credits_limit}
                  detail={t("storage.credits", { used: Number(cloud.credits_used || 0).toFixed(2), limit: cloud.credits_limit ?? "?" })}
                />
                <p className="text-[13px] leading-5 text-muted">
                  {t("storage.photoDetail", {
                    count: data.photos.count,
                    stored: size(cloud.storage_bytes),
                    viewed: size(cloud.bandwidth_bytes),
                  })}
                </p>
              </>
            ) : (
              <p className="text-[13px] text-muted">
                {t("storage.photosOnly", { count: data.photos.count, size: size(data.photos.bytes) })}
              </p>
            )}
          </>
        )}
      </div>
    </div>
  );
}
