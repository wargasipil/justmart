import { Badge, Box, Button, Flex, HStack, IconButton, Input, Stack, Text } from "@chakra-ui/react";
import { SettingsPage } from "@wargasipil/san-ui-kit";
import { notify } from "../../../core/lib/notify";
import { MonitorIcon, PencilIcon, PlusIcon, PrinterIcon } from "lucide-react";
import { useEffect, useState } from "react";
import { useTranslation } from "react-i18next";
import { useNavigate } from "react-router";

import { type KitchenStation, StationPrinterKind } from "@gen/pos_iface/v1/kitchen_pb";

import { serverFieldError } from "../../../core/lib/formErrors";
import { Toggle } from "../../../core/routes/settings/parts/Controls";
import { useMenuCategories } from "../kasir/queries";
import { MK } from "./model";
import { useKitchenSetup, useSetKitchenSettings } from "./queries";
import { StationDialog } from "./StationDialog";

const S = `${MK}setup.`;

// printerText: what a station prints on ("EPSON TM-T82", "LAN 192.168.1.40",
// the receipt printer), or nothing.
function printerText(st: KitchenStation, t: (k: string, v?: Record<string, unknown>) => string): string {
  switch (st.printerKind) {
    case StationPrinterKind.RECEIPT:
      return t(`${S}kind.receipt`);
    case StationPrinterKind.DEVICE:
      return st.printerName || st.printerDeviceId;
    case StationPrinterKind.LAN:
      return t(`${S}lanText`, { address: st.printerAddress.replace(/:9100$/, "") });
  }
  return "";
}

// KitchenSection is Pengaturan > Dapur & printer (card R8, mockup
// resto_settings_1): the stations (each with the menu categories routed to
// it, its ticket printer and "Layar dapur"), "Tambah stasiun", and "Tiket
// dapur" (print on send, print BATAL, the kitchen screen's amber / red
// minutes). The counter flow and "Wajib buka kasir" of the mockup's "Alur
// kasir" stay in Servis & pembayaran and Kasir & laci, where they already are.
export function KitchenSection() {
  const { t } = useTranslation();
  const tr = (k: string, v?: Record<string, unknown>) => t(k, v ?? {}) as string;
  const navigate = useNavigate();
  const q = useKitchenSetup();
  const cats = useMenuCategories().data ?? [];
  const catName = new Map(cats.map((c) => [c.id, c.name]));
  const stations = q.data?.stations ?? [];
  const [editing, setEditing] = useState<KitchenStation | null>(null);
  const [adding, setAdding] = useState(false);
  const setSettings = useSetKitchenSettings();
  const saved = q.data?.settings;
  const [warn, setWarn] = useState("");
  const [late, setLate] = useState("");
  useEffect(() => {
    if (saved) {
      setWarn(String(saved.warnMinutes));
      setLate(String(saved.lateMinutes));
    }
  }, [saved]);

  const put = async (patch: Partial<{ printOnSend: boolean; printVoid: boolean; warnMinutes: number; lateMinutes: number }>) => {
    if (!saved) return;
    try {
      await setSettings.mutateAsync({ ...saved, ...patch } as never);
      notify(t(`${S}settingsSaved`), "success");
    } catch (err) {
      notify.failed({ title: t(`${S}failed`), description: serverFieldError(err).message, error: err });
    }
  };
  const minutesChanged = saved !== undefined && (warn !== String(saved.warnMinutes) || late !== String(saved.lateMinutes));

  return (
    <>
      <SettingsPage.Card
        title={t(`${S}title`)}
        description={t(`${S}text`)}
        actions={
          <HStack gap="2">
            <Button size="sm" variant="ghost" onClick={() => navigate("/kitchen")} data-testid="open-kds">
              <MonitorIcon />
              {t(`${S}openScreen`)}
            </Button>
            <Button size="sm" variant="outline" onClick={() => setAdding(true)} data-testid="station-add">
              <PlusIcon />
              {t(`${S}add`)}
            </Button>
          </HStack>
        }
      >
        <Stack gap="0" data-testid="stations">
          {stations.length === 0 && (
            <Text textStyle="sm" color="ink.muted" py="2" data-testid="stations-empty">
              {t(`${S}empty`)}
            </Text>
          )}
          {stations.map((st) => (
            <Flex
              key={st.id}
              align={{ base: "start", md: "center" }}
              direction={{ base: "column", md: "row" }}
              gap="2"
              py="3"
              borderBottomWidth="1px"
              borderColor="border"
              _last={{ borderBottomWidth: "0" }}
              data-testid={`station-${st.name}`}
            >
              <Text fontWeight="bold" minW="24">
                {st.name}
              </Text>
              <Flex gap="1.5" wrap="wrap" flex="1">
                {st.categoryIds.length === 0 ? (
                  <Text textStyle="xs" color="ink.muted">
                    {stations[0]?.id === st.id ? t(`${S}restHere`) : t(`${S}noCategories`)}
                  </Text>
                ) : (
                  st.categoryIds.map((c) => (
                    <Badge key={c} variant="subtle" size="md">
                      {catName.get(c) ?? "—"}
                    </Badge>
                  ))
                )}
              </Flex>
              <HStack gap="2" flexWrap="wrap">
                {st.printerKind !== StationPrinterKind.UNSPECIFIED && (
                  <Badge variant="outline" size="lg" data-testid="station-printer">
                    <PrinterIcon size={14} />
                    {printerText(st, tr)}
                  </Badge>
                )}
                {st.showOnScreen && (
                  <Badge variant="outline" size="lg" data-testid="station-screen-on">
                    <MonitorIcon size={14} />
                    {t(`${S}screen`)}
                  </Badge>
                )}
                <IconButton size="xs" variant="ghost" aria-label={t(`${S}edit`, { name: st.name })} onClick={() => setEditing(st)} data-testid={`station-edit-${st.name}`}>
                  <PencilIcon />
                </IconButton>
              </HStack>
            </Flex>
          ))}
        </Stack>
      </SettingsPage.Card>
      <SettingsPage.Card title={t(`${S}ticketsTitle`)} description={t(`${S}ticketsText`)}>
        <SettingsPage.Row label={t(`${S}printOnSend`)} labelId="kitchen-print-send">
          <Toggle checked={saved?.printOnSend ?? true} disabled={!saved || setSettings.isPending} onChange={(v) => void put({ printOnSend: v })} labelledBy="kitchen-print-send" />
        </SettingsPage.Row>
        <SettingsPage.Row label={t(`${S}printVoid`)} labelId="kitchen-print-void">
          <Toggle checked={saved?.printVoid ?? true} disabled={!saved || setSettings.isPending} onChange={(v) => void put({ printVoid: v })} labelledBy="kitchen-print-void" />
        </SettingsPage.Row>
        <SettingsPage.Row label={t(`${S}colours`)} help={t(`${S}coloursHelp`)} htmlFor="kitchen-warn">
          <HStack gap="2" flexWrap="wrap">
            <Text textStyle="sm" color="ink.muted">
              {t(`${S}amberAfter`)}
            </Text>
            <Input id="kitchen-warn" size="sm" w="16" inputMode="numeric" value={warn} onChange={(e) => setWarn(e.currentTarget.value)} data-testid="kitchen-warn" />
            <Text textStyle="sm" color="ink.muted">
              {t(`${S}redAfter`)}
            </Text>
            <Input size="sm" w="16" inputMode="numeric" value={late} aria-label={t(`${S}redAfter`)} onChange={(e) => setLate(e.currentTarget.value)} data-testid="kitchen-late" />
            <Text textStyle="sm" color="ink.muted">
              {t(`${S}min`)}
            </Text>
            <Button
              size="sm"
              variant="outline"
              disabled={!minutesChanged}
              loading={setSettings.isPending}
              onClick={() => void put({ warnMinutes: Number(warn) || 0, lateMinutes: Number(late) || 0 })}
              data-testid="kitchen-minutes-save"
            >
              {t("common.save")}
            </Button>
          </HStack>
        </SettingsPage.Row>
      </SettingsPage.Card>
      <Box>
        <StationDialog open={adding || editing !== null} station={editing} stations={stations} onClose={() => (setAdding(false), setEditing(null))} />
      </Box>
    </>
  );
}
