import { Button, chakra, HStack, IconButton, Menu, Portal, Progress, Stack, Text } from "@chakra-ui/react";
import { type Column, formatShortDate, icons, type Lang, StatusBadge } from "@wargasipil/san-ui-kit";
import type { TFunction } from "i18next";
import { ChevronRightIcon, PencilIcon, ShoppingCartIcon, XCircleIcon } from "lucide-react";
import { useTranslation } from "react-i18next";

import type { Prescription } from "@gen/prescription_iface/v1/prescription_pb";

import { canEditRx, givenOf, quickOfStatus, rxTone, ymdOfIso } from "../../../../core/lib/rx";

export const K = "pack.pharmacy.prescriptions.";

export interface RxActions {
  open(r: Prescription): void;
  fill(r: Prescription): void;
  edit(r: Prescription): void;
  cancel(r: Prescription): void;
  // canWrite: the role may create/edit/cancel (owner, admin, apoteker).
  canWrite: boolean;
}

export const dayOf = (iso: string, lang: Lang) => {
  const d = ymdOfIso(iso);
  return d ? formatShortDate(d, lang) : "—";
};

export const statusText = (t: TFunction, r: Prescription) => t(`${K}status.${quickOfStatus(r.status)}`);

export function RxStatus({ r }: { r: Prescription }) {
  const { t } = useTranslation();
  return <StatusBadge status={rxTone(quickOfStatus(r.status))} label={statusText(t, r)} size="sm" />;
}

// GivenCell: a bar and "2/3 item" (lines given in full).
export function GivenCell({ r }: { r: Prescription }) {
  const { t } = useTranslation();
  const g = givenOf(r.items);
  return (
    <HStack gap="2" minW="36" aria-label={t(`${K}givenLabel`, { given: g.given, total: g.total })}>
      <Progress.Root value={g.share * 100} size="xs" flex="1" colorPalette="brand" maxW="24">
        <Progress.Track>
          <Progress.Range />
        </Progress.Track>
      </Progress.Root>
      <Text textStyle="sm" color="ink.muted" whiteSpace="nowrap" fontVariantNumeric="tabular-nums">
        {t(`${K}givenOf`, { given: g.given, total: g.total })}
      </Text>
    </HStack>
  );
}

// FillButton: the fast "Tebus" on an active prescription (full width on
// phone cards).
export function FillButton({ r, actions, full = false }: { r: Prescription; actions: RxActions; full?: boolean }) {
  const { t } = useTranslation();
  if (r.status !== "ACTIVE") return null;
  return (
    <Button
      size={full ? "sm" : "xs"}
      variant="outline"
      w={full ? "full" : undefined}
      aria-label={t(`${K}fillOf`, { no: r.rxNo })}
      onClick={(e) => {
        e.stopPropagation();
        actions.fill(r);
      }}
      data-testid={`fill-${r.rxNo}`}
    >
      <ShoppingCartIcon />
      {full ? t(`${K}fillAtCashier`) : t(`${K}fill`)}
    </Button>
  );
}

// RowMenu: open, fill, edit, and Batalkan resep last in red (active ones,
// roles that may write).
export function RowMenu({ r, actions }: { r: Prescription; actions: RxActions }) {
  const { t } = useTranslation();
  const active = r.status === "ACTIVE";
  return (
    <Menu.Root positioning={{ placement: "bottom-end" }}>
      <Menu.Trigger asChild>
        <IconButton
          variant="ghost"
          size="sm"
          color="brand.fg"
          aria-label={t(`${K}rowMenu`, { no: r.rxNo })}
          onClick={(e) => e.stopPropagation()}
          data-testid={`row-menu-${r.rxNo}`}
        >
          <icons.more />
        </IconButton>
      </Menu.Trigger>
      <Portal>
        <Menu.Positioner>
          <Menu.Content minW="44" onClick={(e) => e.stopPropagation()}>
            <Menu.Item value="open" onSelect={() => actions.open(r)}>
              <ChevronRightIcon />
              {t(`${K}open`)}
            </Menu.Item>
            {active && (
              <Menu.Item value="fill" onSelect={() => actions.fill(r)}>
                <ShoppingCartIcon />
                {t(`${K}fillAtCashier`)}
              </Menu.Item>
            )}
            {active && actions.canWrite && (
              <>
                {canEditRx(r).ok ? (
                  <Menu.Item value="edit" onSelect={() => actions.edit(r)}>
                    <PencilIcon />
                    {t(`${K}edit`)}
                  </Menu.Item>
                ) : (
                  <Menu.Item value="edit" disabled alignItems="start" data-testid={`row-edit-locked-${r.rxNo}`}>
                    <PencilIcon />
                    <Stack gap="0">
                      <Text>{t(`${K}edit`)}</Text>
                      <Text textStyle="xs" color="ink.muted" whiteSpace="normal">
                        {t(`${K}editLockedShort`)}
                      </Text>
                    </Stack>
                  </Menu.Item>
                )}
                <Menu.Separator />
                <Menu.Item value="cancel" color="red.fg" onSelect={() => actions.cancel(r)}>
                  <XCircleIcon />
                  {t(`${K}cancel`)}
                </Menu.Item>
              </>
            )}
          </Menu.Content>
        </Menu.Positioner>
      </Portal>
    </Menu.Root>
  );
}

export type RxColumn = "no" | "patient" | "doctor" | "issued" | "given" | "status" | "actions" | "line" | "fill";

// columnsOf: the table (desktop) or the cards (phones, the accepted m_sell:
// patient + status on top, doctor and date, given, a full-width "Tebus di
// kasir" on active ones).
export function columnsOf({ t, lang, actions, phone }: { t: TFunction; lang: Lang; actions: RxActions; phone: boolean }): Column<Prescription, RxColumn>[] {
  if (phone) {
    return [
      { key: "patient", header: t(`${K}col.patient`), sortable: false, value: (r) => r.customerName || "—", card: "title" },
      { key: "status", header: t(`${K}col.status`), sortable: false, value: (r) => statusText(t, r), cell: (r) => <RxStatus r={r} />, card: "badge" },
      {
        key: "line",
        header: "",
        sortable: false,
        cell: (r) => {
          const g = givenOf(r.items);
          return (
            <chakra.span display="inline-flex" flexDirection="column" gap="0.5" color="ink.muted">
              <chakra.span>
                {r.issuerName} · {dayOf(r.issuedAt, lang)}
              </chakra.span>
              <chakra.span>
                <chakra.span fontFamily="mono">{r.rxNo}</chakra.span> · {t(`${K}givenOf`, { given: g.given, total: g.total })}
              </chakra.span>
            </chakra.span>
          );
        },
        card: "meta",
      },
      { key: "fill", header: "", sortable: false, cell: (r) => <FillButton r={r} actions={actions} full />, card: "meta" },
    ];
  }
  return [
    {
      key: "no",
      header: t(`${K}col.no`),
      sortable: false,
      value: (r) => r.rxNo,
      cell: (r) => (
        <chakra.span fontFamily="mono" textStyle="sm">
          {r.rxNo}
        </chakra.span>
      ),
      width: "9rem",
    },
    { key: "patient", header: t(`${K}col.patient`), sortable: false, value: (r) => r.customerName || "—" },
    { key: "doctor", header: t(`${K}col.doctor`), sortable: false, value: (r) => r.issuerName },
    {
      key: "issued",
      header: t(`${K}col.issued`),
      sortable: false,
      value: (r) => r.issuedAt,
      cell: (r) => (
        <chakra.span display="block">
          <Text textStyle="sm">{dayOf(r.issuedAt, lang)}</Text>
          <Text textStyle="xs" color="ink.muted">
            {t(`${K}validUntil`, { date: dayOf(r.expiresAt, lang) })}
          </Text>
        </chakra.span>
      ),
    },
    { key: "given", header: t(`${K}col.given`), sortable: false, cell: (r) => <GivenCell r={r} /> },
    { key: "status", header: t(`${K}col.status`), sortable: false, value: (r) => statusText(t, r), cell: (r) => <RxStatus r={r} /> },
    {
      key: "actions",
      header: "",
      sortable: false,
      cell: (r) => (
        <chakra.span display="flex" alignItems="center" justifyContent="flex-end" gap="1">
          <FillButton r={r} actions={actions} />
          <RowMenu r={r} actions={actions} />
        </chakra.span>
      ),
      width: "8rem",
    },
  ];
}
