import type { Backup } from "@gen/backup_iface/v1/backup_pb";

import i18n from "../../../lib/i18n";
import { backupKindKey } from "../model";
import { K } from "./Controls";

// Texts for one backup row, shared by the list and the restore picker.

export const backupWhen = (sec: bigint | number, lang: string) =>
  new Date(Number(sec) * 1000).toLocaleString(lang.startsWith("en") ? "en-GB" : "id-ID", {
    day: "numeric",
    month: "short",
    year: "numeric",
    hour: "2-digit",
    minute: "2-digit",
  });

// kindLabel is the Jenis cell: Otomatis, Manual · Heri, Sebelum pulihkan · Heri.
export function kindLabel(b: Backup): string {
  const kind = i18n.t(`${K}bk.kind.${backupKindKey(b.kind)}`);
  return b.createdByName ? i18n.t(`${K}bk.kindBy`, { kind, name: b.createdByName }) : kind;
}

// The reason a server cannot restore in-app (a backup.restore_* token).
export const reasonText = (token: string) => {
  const key = `serverErrors.${token.replace(/_([a-z])/g, (_, c: string) => c.toUpperCase())}`;
  return i18n.exists(key) ? i18n.t(key) : "";
};

