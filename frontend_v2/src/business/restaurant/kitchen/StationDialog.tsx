import { Badge, Box, chakra, Checkbox, Flex, IconButton, Input, RadioGroup, Stack, Text } from "@chakra-ui/react";
import { confirm, FormDialog } from "@wargasipil/san-ui-kit";
import { notify } from "../../../core/lib/notify";
import { useEffect, useState } from "react";
import { useTranslation } from "react-i18next";
import { Trash2Icon } from "lucide-react";

import { type KitchenStation, StationPrinterKind } from "@gen/pos_iface/v1/kitchen_pb";

import { serverFieldError } from "../../../core/lib/formErrors";
import { Toggle } from "../../../core/routes/settings/parts/Controls";
import { useConnectors } from "../../../core/routes/pos/queries";
import { useMenuCategories } from "../kasir/queries";
import { MK } from "./model";
import { useCreateStation, useDeleteStation, useUpdateStation } from "./queries";

const S = `${MK}setup.`;

type Kind = "none" | "receipt" | "device" | "lan";
const KIND_OF: Record<Kind, StationPrinterKind> = {
  none: StationPrinterKind.UNSPECIFIED,
  receipt: StationPrinterKind.RECEIPT,
  device: StationPrinterKind.DEVICE,
  lan: StationPrinterKind.LAN,
};
const kindOf = (k: StationPrinterKind): Kind =>
  k === StationPrinterKind.RECEIPT ? "receipt" : k === StationPrinterKind.DEVICE ? "device" : k === StationPrinterKind.LAN ? "lan" : "none";

interface Draft {
  name: string;
  kind: Kind;
  device: string;
  printerName: string;
  address: string;
  screen: boolean;
  categories: string[];
}

const EMPTY: Draft = { name: "", kind: "none", device: "", printerName: "", address: "", screen: true, categories: [] };

// StationDialog adds or changes a kitchen station (Pengaturan > Dapur &
// printer, mockup resto_settings_1): its name, the menu categories routed to
// it (a category taken from another station moves here), its ticket printer
// (none / the receipt printer / a printer on a print connector / a LAN
// printer) and whether it shows on the kitchen screen ("Layar dapur").
export function StationDialog({
  open,
  station,
  stations,
  onClose,
}: {
  open: boolean;
  station: KitchenStation | null;
  stations: readonly KitchenStation[];
  onClose(): void;
}) {
  const { t } = useTranslation();
  const cats = useMenuCategories().data ?? [];
  const connectors = useConnectors().data ?? [];
  const create = useCreateStation();
  const update = useUpdateStation();
  const remove = useDeleteStation();
  const [d, setD] = useState<Draft>(EMPTY);
  const [err, setErr] = useState("");
  useEffect(() => {
    if (!open) return;
    setErr("");
    setD(
      station
        ? {
            name: station.name,
            kind: kindOf(station.printerKind),
            device: station.printerDeviceId,
            printerName: station.printerName,
            address: station.printerAddress,
            screen: station.showOnScreen,
            categories: [...station.categoryIds],
          }
        : EMPTY,
    );
  }, [open, station]);
  const owner = new Map<string, string>();
  for (const s of stations) for (const c of s.categoryIds) owner.set(c, s.name);

  const save = async () => {
    const body = {
      name: d.name,
      printerKind: KIND_OF[d.kind],
      printerDeviceId: d.device,
      printerName: d.printerName,
      printerAddress: d.address,
      showOnScreen: d.screen,
      categoryIds: d.categories,
    };
    try {
      if (station) await update.mutateAsync({ id: station.id, ...body });
      else await create.mutateAsync(body);
      notify(t(`${S}saved`, { name: d.name.trim() }), "success");
      return true;
    } catch (e) {
      setErr(serverFieldError(e).message);
      return false;
    }
  };
  const del = async () => {
    if (!station) return;
    const ok = await confirm({ title: t(`${S}deleteTitle`, { name: station.name }), description: t(`${S}deleteText`), confirmLabel: t("common.delete"), destructive: true });
    if (!ok) return;
    try {
      await remove.mutateAsync(station.id);
      onClose();
    } catch (e) {
      notify.failed({ title: t(`${S}failed`), description: serverFieldError(e).message, error: e });
    }
  };
  const kinds: { value: Kind; label: string }[] = [
    { value: "none", label: t(`${S}kind.none`) },
    { value: "receipt", label: t(`${S}kind.receipt`) },
    { value: "device", label: t(`${S}kind.device`) },
    { value: "lan", label: t(`${S}kind.lan`) },
  ];
  const devicePrinters = connectors.flatMap((c) => c.printerNames.map((p) => ({ device: c.deviceId, deviceName: c.deviceName, printer: p })));

  return (
    <FormDialog
      open={open}
      onOpenChange={({ open: o }) => !o && onClose()}
      title={station ? t(`${S}editTitle`, { name: station.name }) : t(`${S}addTitle`)}
      saveLabel={t("common.save")}
      cancelLabel={t("common.cancel")}
      size="md"
      onSubmit={save}
      data-testid="station-dialog"
    >
      <Stack gap="4">
        <Box>
          <chakra.label htmlFor="station-name" textStyle="sm" fontWeight="medium">
            {t(`${S}name`)}
          </chakra.label>
          <Input id="station-name" mt="1" value={d.name} maxLength={30} placeholder={t(`${S}namePlaceholder`)} onChange={(e) => setD({ ...d, name: e.currentTarget.value })} data-testid="station-name" />
        </Box>
        <Box>
          <Text textStyle="sm" fontWeight="medium" id="station-cats">
            {t(`${S}categories`)}
          </Text>
          <Text textStyle="xs" color="ink.muted" mb="2">
            {t(`${S}categoriesHelp`)}
          </Text>
          <Flex gap="2" wrap="wrap" role="group" aria-labelledby="station-cats">
            {cats.map((c) => {
              const on = d.categories.includes(c.id);
              const elsewhere = owner.get(c.id);
              return (
                <Checkbox.Root
                  key={c.id}
                  size="sm"
                  checked={on}
                  onCheckedChange={({ checked }) =>
                    setD({ ...d, categories: checked ? [...d.categories, c.id] : d.categories.filter((x) => x !== c.id) })
                  }
                  borderWidth="1px"
                  borderColor={on ? "brand.solid" : "border"}
                  rounded="md"
                  px="2.5"
                  py="1.5"
                  data-testid={`station-cat-${c.name}`}
                >
                  <Checkbox.HiddenInput />
                  <Checkbox.Control />
                  <Checkbox.Label>
                    {c.name}
                    {elsewhere && elsewhere !== station?.name && !on ? (
                      <Text as="span" color="ink.muted" textStyle="xs">
                        {" "}
                        · {elsewhere}
                      </Text>
                    ) : null}
                  </Checkbox.Label>
                </Checkbox.Root>
              );
            })}
          </Flex>
        </Box>
        <Box>
          <Text textStyle="sm" fontWeight="medium" id="station-kind" mb="1">
            {t(`${S}printer`)}
          </Text>
          {/* Four choices wrap on a phone (a segment strip ran off the window). */}
          <RadioGroup.Root value={d.kind} onValueChange={({ value }) => value && setD({ ...d, kind: value as Kind })} aria-labelledby="station-kind" size="sm">
            <Flex gap="2" wrap="wrap">
              {kinds.map((k) => (
                <RadioGroup.Item
                  key={k.value}
                  value={k.value}
                  borderWidth="1px"
                  borderColor={d.kind === k.value ? "brand.solid" : "border"}
                  rounded="md"
                  px="2.5"
                  py="1.5"
                  data-testid={`station-kind-${k.value}`}
                >
                  <RadioGroup.ItemHiddenInput />
                  <RadioGroup.ItemIndicator />
                  <RadioGroup.ItemText>{k.label}</RadioGroup.ItemText>
                </RadioGroup.Item>
              ))}
            </Flex>
          </RadioGroup.Root>
          {d.kind === "receipt" && (
            <Text textStyle="xs" color="ink.muted" mt="2">
              {t(`${S}receiptHelp`)}
            </Text>
          )}
          {d.kind === "device" && (
            <Stack gap="2" mt="2">
              {devicePrinters.length > 0 ? (
                <Flex gap="2" wrap="wrap">
                  {devicePrinters.map((p) => {
                    const on = d.device === p.device && d.printerName === p.printer;
                    return (
                      <Badge
                        key={`${p.device}:${p.printer}`}
                        as="button"
                        size="lg"
                        variant={on ? "solid" : "outline"}
                        colorPalette="brand"
                        cursor="pointer"
                        onClick={() => setD({ ...d, device: p.device, printerName: p.printer })}
                      >
                        {p.printer} · {p.deviceName || p.device}
                      </Badge>
                    );
                  })}
                </Flex>
              ) : (
                <Text textStyle="xs" color="ink.muted">
                  {t(`${S}noConnector`)}
                </Text>
              )}
              <Input size="sm" value={d.printerName} placeholder={t(`${S}printerName`)} aria-label={t(`${S}printerName`)} onChange={(e) => setD({ ...d, printerName: e.currentTarget.value })} data-testid="station-printer-name" />
            </Stack>
          )}
          {d.kind === "lan" && (
            <Input mt="2" size="sm" value={d.address} placeholder="192.168.1.40:9100" aria-label={t(`${S}address`)} onChange={(e) => setD({ ...d, address: e.currentTarget.value })} data-testid="station-address" />
          )}
        </Box>
        <Flex align="center" justify="space-between" gap="3">
          <Box>
            <Text textStyle="sm" fontWeight="medium" id="station-screen">
              {t(`${S}screen`)}
            </Text>
            <Text textStyle="xs" color="ink.muted">
              {t(`${S}screenHelp`)}
            </Text>
          </Box>
          <Toggle checked={d.screen} onChange={(screen) => setD({ ...d, screen })} labelledBy="station-screen" />
        </Flex>
        {err && (
          <Text textStyle="sm" color="fg.error" data-testid="station-error">
            {err}
          </Text>
        )}
        {station && (
          <Flex justify="flex-start">
            <IconButton size="sm" variant="ghost" color="fg.error" aria-label={t(`${S}delete`)} onClick={() => void del()} data-testid="station-delete">
              <Trash2Icon />
            </IconButton>
          </Flex>
        )}
      </Stack>
    </FormDialog>
  );
}
