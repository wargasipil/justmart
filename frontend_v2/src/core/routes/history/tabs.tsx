import { Text } from "@chakra-ui/react";
import { DetailPage, type DetailTabTree } from "@wargasipil/san-ui-kit";
import { FileTextIcon, HistoryIcon } from "lucide-react";
import { useTranslation } from "react-i18next";
import { useSearchParams } from "react-router";
import type { TFunction } from "i18next";

import { HistoryPanel } from "./HistoryPanel";
import { K } from "./model";
import { type DocKind, useHistory } from "./queries";

// A document page's two rail tabs (card HS1): "Rincian" (the page as it was)
// and "Riwayat" (count). The tab is in the address (?tab=riwayat) so a link
// can open it; on a phone the kit shows them as chips under the header.
// Rincian holds the DetailPage.Document in a `plain` DetailPage.Panel (kit
// 0.4.0, card KU1: no second card around the document's cards); Riwayat is
// HistoryTabPanel below. Both render only while their tab is on show.

export const DETAILS_TAB = "rincian";
export const HISTORY_TAB = "riwayat";

export function useDocTab(): [string, (value: string) => void] {
  const [params, setParams] = useSearchParams();
  const tab = params.get("tab") === HISTORY_TAB ? HISTORY_TAB : DETAILS_TAB;
  const setTab = (value: string) => {
    const next = new URLSearchParams(params);
    if (value === HISTORY_TAB) next.set("tab", HISTORY_TAB);
    else next.delete("tab");
    setParams(next, { replace: true });
  };
  return [tab, setTab];
}

export function docTabs(t: TFunction, count: number | undefined): DetailTabTree {
  return [
    { value: DETAILS_TAB, label: t(`${K}tab.details`), icon: <FileTextIcon /> },
    { value: HISTORY_TAB, label: t(`${K}tab.history`), icon: <HistoryIcon />, ...(count === undefined ? {} : { count }) },
  ];
}

// useHistoryCount: the Riwayat tab's count (the first page's total, shared in
// the cache with the panel).
export const useHistoryCount = (kind: DocKind, id: string) => useHistory(kind, id, 0).data?.total;

export function HistoryTabPanel({ kind, id }: { kind: DocKind; id: string }) {
  const { t } = useTranslation();
  return (
    <DetailPage.Panel
      value={HISTORY_TAB}
      title={t(`${K}title`)}
      actions={
        <Text textStyle="xs" color="ink.muted">
          {t(`${K}note`)}
        </Text>
      }
    >
      <HistoryPanel kind={kind} id={id} />
    </DetailPage.Panel>
  );
}
