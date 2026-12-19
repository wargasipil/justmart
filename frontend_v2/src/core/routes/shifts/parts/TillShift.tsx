import { Badge, Box, Button, Menu, Portal, Text } from "@chakra-ui/react";
import { EmptyState } from "@wargasipil/san-ui-kit";
import { ArrowLeftRightIcon, ChevronDownIcon, FileTextIcon, LockIcon, LockOpenIcon, VaultIcon } from "lucide-react";
import { type ReactNode, useEffect, useState } from "react";
import { useTranslation } from "react-i18next";
import { useNavigate } from "react-router";

import type { Shift } from "@gen/pos_iface/v1/shift_pb";

import { useLang } from "../../suppliers/format";
import { saveDrawer } from "../model";
import { useDrawers, useTillShift } from "../queries";
import { K, money } from "../words";
import { CashMoveDialog, CloseShiftDialog, OpenShiftDialog } from "./ShiftDialogs";

export const reportHref = (id: string) => `/shifts/report/${id}`;

type Open = "open" | "move" | "close" | null;

// useTillShiftControls is Buka / Tutup kasir on the Kasir (card R4, every
// business type): this PC's drawer and its open shift, the drawer chip for
// the cashier's bar with its menu (Kas masuk / keluar, Tutup kasir, Laporan
// shift, Ganti laci), the three windows, and the gate: with "Wajib buka
// kasir" on and no open shift the Kasir is BLOCKED (decision R-D8 a) until
// the drawer is opened; off, nothing stops a sale (the chip says the drawer
// is closed).
export function useTillShiftControls({ who, onLeave }: { who: string; onLeave(): void }) {
  const { t } = useTranslation();
  const lang = useLang();
  const navigate = useNavigate();
  const q = useTillShift();
  const drawersQ = useDrawers();
  const [dialog, setDialog] = useState<Open>(null);
  const data = q.data;
  const shift = data?.shift;
  const drawer = data?.drawer;
  const blocked = !!data && data.requireShift && !shift;
  // A blocked till opens the Buka kasir window at once.
  useEffect(() => {
    if (blocked) setDialog("open");
  }, [blocked]);

  const drawers = drawersQ.data?.rows ?? [];
  const pickDrawer = (id: string) => {
    saveDrawer(q.warehouse, id);
    void q.refetch();
  };
  const drawerName = drawer?.name ?? t(`${K}drawer`);

  const chipOf = (compact: boolean): ReactNode => !drawer ? null : (
    <Menu.Root positioning={{ placement: "bottom-start" }}>
      <Menu.Trigger asChild>
        <Button
          size="xs"
          variant="subtle"
          colorPalette={shift ? "green" : "orange"}
          rounded="full"
          aria-label={t(`${K}menu.label`, { drawer: drawerName })}
          data-testid="pos-shift"
          data-state={shift ? "open" : "closed"}
        >
          {shift ? <LockOpenIcon /> : <LockIcon />}
          {compact ? drawerName : shift ? t(`${K}menu.openShort`, { drawer: drawerName, who: shift.openedByName }) : t(`${K}menu.closedShort`, { drawer: drawerName })}
          <ChevronDownIcon />
        </Button>
      </Menu.Trigger>
      <Portal>
        <Menu.Positioner>
          <Menu.Content minW="56" data-testid="pos-shift-menu">
            {shift ? (
              <>
                <Box px="2" py="1.5">
                  <Text textStyle="xs" color="ink.muted" data-testid="pos-shift-expected">
                    {t(`${K}menu.expected`, { amount: money(shift.expectedCash, lang) })}
                  </Text>
                </Box>
                <Menu.Item value="move" onClick={() => setDialog("move")} data-testid="pos-shift-move">
                  <VaultIcon />
                  {t(`${K}menu.move`)}
                </Menu.Item>
                <Menu.Item value="close" onClick={() => setDialog("close")} data-testid="pos-shift-close">
                  <LockIcon />
                  {t(`${K}menu.close`)}
                </Menu.Item>
                <Menu.Item value="report" onClick={() => navigate(reportHref(shift.id))}>
                  <FileTextIcon />
                  {t(`${K}menu.report`)}
                </Menu.Item>
              </>
            ) : (
              <Menu.Item value="open" onClick={() => setDialog("open")} data-testid="pos-shift-open">
                <LockOpenIcon />
                {t(`${K}menu.openNow`)}
              </Menu.Item>
            )}
            {drawers.length > 1 && !shift && (
              <Menu.ItemGroup>
                <Menu.ItemGroupLabel>
                  <ArrowLeftRightIcon size="12" style={{ display: "inline", marginRight: 4 }} />
                  {t(`${K}menu.switch`)}
                </Menu.ItemGroupLabel>
                <Menu.RadioItemGroup value={drawer.id} onValueChange={({ value }) => pickDrawer(value)}>
                  {drawers.map((d) => (
                    <Menu.RadioItem key={d.id} value={d.id}>
                      {d.name}
                      {d.openShiftId && (
                        <Badge size="xs" colorPalette="green" ms="2">
                          {d.openByName}
                        </Badge>
                      )}
                      <Menu.ItemIndicator />
                    </Menu.RadioItem>
                  ))}
                </Menu.RadioItemGroup>
              </Menu.ItemGroup>
            )}
          </Menu.Content>
        </Menu.Positioner>
      </Portal>
    </Menu.Root>
  );

  const close = () => setDialog(null);
  const dialogs = (
    <>
      <OpenShiftDialog
        open={dialog === "open"}
        drawerId={drawer?.id ?? ""}
        drawerName={drawerName}
        who={who}
        last={data?.lastClosed}
        onLater={() => {
          close();
          if (blocked) onLeave();
        }}
        onOpened={() => {
          close();
          void q.refetch();
        }}
      />
      <CashMoveDialog open={dialog === "move"} shift={shift} onClose={close} />
      <CloseShiftDialog
        open={dialog === "close"}
        shift={shift}
        onClose={close}
        onClosed={(s: Shift) => {
          close();
          // The report right after closing (mockup: "shift report after closing").
          requestAnimationFrame(() => navigate(reportHref(s.id)));
        }}
      />
    </>
  );

  // The gate behind a blocked till's Buka kasir window.
  const gate: ReactNode = blocked ? (
    <Box minH="100dvh" bg="page" px="4" py="16" data-testid="pos-shift-gate">
      <Box maxW="md" mx="auto" bg="surface" borderWidth="1px" borderColor="border" rounded="lg" p="6">
        <EmptyState.Root size="sm">
          <EmptyState.Indicator>
            <LockIcon />
          </EmptyState.Indicator>
          <EmptyState.Title>{t(`${K}gate.title`)}</EmptyState.Title>
          <EmptyState.Description>{t(`${K}gate.text`)}</EmptyState.Description>
        </EmptyState.Root>
        <Button colorPalette="brand" w="full" mt="4" onClick={() => setDialog("open")} data-testid="pos-shift-gate-open">
          <LockOpenIcon />
          {t(`${K}open.submit`)}
        </Button>
      </Box>
    </Box>
  ) : null;

  // compactChip: a phone's narrow bar shows the drawer's name alone (its
  // colour and lock icon still say open / closed).
  return { shiftId: shift?.id ?? "", chip: chipOf(false), compactChip: chipOf(true), dialogs, gate, loading: q.isPending };
}
