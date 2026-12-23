import { Badge, chakra, Flex, Stack, Textarea } from "@chakra-ui/react";
import { SettingsPage } from "@wargasipil/san-ui-kit";
import { useTranslation } from "react-i18next";

import type { Paper } from "../model";
import { useConnectors, usePrintingInfo } from "../queries";
import type { SettingsForm } from "../useSettingsForm";
import { Choice, K } from "./Controls";
import { ReceiptLogoRows } from "./ReceiptLogo";
import { ChoiceSelect } from "../../../components/ChoiceSelect";
import { printerChoices, savedPrinter, savedPrinterDevice, type PrinterConnector } from "../../../lib/printer";

// PrintingSection is Pengaturan ▸ Pencetakan: where the Print receipt button
// prints (the server's print mode decides what can be picked: a connector
// and its printer, a printer on the server PC, or the network printer from
// config.yaml), then the receipt itself: paper width, header and footer.
// Saved with the page's Simpan.
export function PrintingSection({ form }: { form: SettingsForm }) {
  const { t } = useTranslation();
  const k = `${K}pr.`;
  const info = usePrintingInfo();
  const mode = info.data?.mode ?? "tcp";
  const connectorsQ = useConnectors(mode === "connector");
  const { values, set } = form;
  if (!values) return null;
  const connectors = connectorsQ.data ?? [];
  const printers = connectors.find((c) => c.deviceId === values.connector)?.printerNames ?? [];
  const local = info.data?.localPrinters ?? [];
  // A saved choice that is not connected right now still shows.
  const withSaved = (list: readonly string[], saved: string) => (saved && !list.includes(saved) ? [...list, saved] : list);
  const modeLabel = mode === "usb" ? t(`${k}modeUsb`) : mode === "connector" ? t(`${k}modeConnector`) : t(`${k}modeTcp`);

  return (
    <>
      <SettingsPage.Card title={t(`${k}title`)} description={t(`${k}text`)}>
        <SettingsPage.Row label={t(`${k}mode`)} help={t(`${k}modeHelp`)} labelId="set-pmode">
          <chakra.span fontWeight="medium" aria-labelledby="set-pmode">
            {modeLabel}
          </chakra.span>
        </SettingsPage.Row>

        {mode === "tcp" && (
          <chakra.p textStyle="sm" color="ink.muted" pt="2">
            {t(`${k}tcpText`)}
          </chakra.p>
        )}

        {mode === "connector" && (
          <>
            <SettingsPage.Row label={t(`${k}connectors`)} help={t(`${k}connectorsHelp`)} labelId="set-conn-list">
              {connectors.length === 0 ? (
                <chakra.span textStyle="sm" color="ink.muted">
                  {t(`${k}noConnectors`)}
                </chakra.span>
              ) : (
                <Stack gap="1" aria-labelledby="set-conn-list">
                  {connectors.map((c) => (
                    <Flex key={c.deviceId} align="center" gap="2" textStyle="sm">
                      <Badge size="sm" colorPalette="green" variant="subtle">
                        {t(`${k}online`)}
                      </Badge>
                      <chakra.span fontWeight="medium">{c.deviceName || c.deviceId}</chakra.span>
                      <chakra.span color="ink.muted" truncate>
                        {c.printerNames.join(", ") || "–"}
                      </chakra.span>
                    </Flex>
                  ))}
                </Stack>
              )}
            </SettingsPage.Row>
            <SettingsPage.Row label={t(`${k}connector`)} help={t(`${k}connectorHelp`)} htmlFor="set-connector">
              <ChoiceSelect
                maxW={{ md: "22rem" }}
                id="set-connector"
                value={values.connector}
                onChange={(v) => {
                  set("connector", v);
                  set("printer", "");
                }}
                items={[
                  { value: "", label: t(`${k}auto`) },
                  ...connectors.map((c) => ({ value: c.deviceId, label: c.deviceName || c.deviceId })),
                  ...(values.connector && !connectors.some((c) => c.deviceId === values.connector)
                    ? [{ value: values.connector, label: values.connector }]
                    : []),
                ]}
              />
            </SettingsPage.Row>
            <SettingsPage.Row label={t(`${k}printer`)} help={t(`${k}printerHelp`)} htmlFor="set-printer">
              <ChoiceSelect
                maxW={{ md: "22rem" }}
                id="set-printer"
                value={values.printer}
                onChange={(v) => set("printer", v)}
                items={[{ value: "", label: t(`${k}printerDefault`) }, ...withSaved(printers, values.printer).map((p) => ({ value: p, label: p }))]}
              />
            </SettingsPage.Row>
            <ThisPcPrinter connectors={connectors} />
          </>
        )}

        {mode === "usb" && (
          <SettingsPage.Row
            label={t(`${k}usbPrinter`)}
            help={local.length === 0 ? t(`${k}noLocal`) : t(`${k}usbPrinterHelp`)}
            htmlFor="set-usb"
          >
            <ChoiceSelect
              maxW={{ md: "22rem" }}
              id="set-usb"
              value={values.printer}
              onChange={(v) => {
                set("connector", "");
                set("printer", v);
              }}
              items={[{ value: "", label: t(`${k}hostDefault`) }, ...withSaved(local, values.printer).map((p) => ({ value: p, label: p }))]}
            />
          </SettingsPage.Row>
        )}
      </SettingsPage.Card>

      <SettingsPage.Card title={t(`${k}receipt`)} description={t(`${k}receiptText`)}>
        <SettingsPage.Row label={t(`${k}paper`)} help={t(`${k}paperHelp`)} labelId="set-paper">
          <Choice<Paper>
            value={values.paper}
            labelledBy="set-paper"
            items={[
              { value: "58", label: t(`${k}mm`, { n: 58 }) },
              { value: "80", label: t(`${k}mm`, { n: 80 }) },
            ]}
            onChange={(v) => set("paper", v)}
          />
        </SettingsPage.Row>
        <ReceiptLogoRows form={form} />
        <SettingsPage.Row label={t(`${k}header`)} help={t(`${k}headerHelp`)} htmlFor="set-header">
          <Textarea
            id="set-header"
            rows={3}
            autoresize
            maxW={{ md: "22rem" }}
            placeholder={t(`${k}headerPlaceholder`)}
            value={values.header}
            onChange={(e) => set("header", e.currentTarget.value)}
          />
        </SettingsPage.Row>
        <SettingsPage.Row label={t(`${k}footer`)} help={t(`${k}footerHelp`)} htmlFor="set-footer">
          <Textarea
            id="set-footer"
            rows={2}
            autoresize
            maxW={{ md: "22rem" }}
            placeholder={t(`${k}footerPlaceholder`)}
            value={values.footer}
            onChange={(e) => set("footer", e.currentTarget.value)}
          />
        </SettingsPage.Row>
      </SettingsPage.Card>
    </>
  );
}

// ThisPcPrinter: the receipt printer THIS computer picked in the Kasir's
// printer menu (kept in this browser; read-only here). The shop default above
// is only for till computers that have not picked one.
function ThisPcPrinter({ connectors }: { connectors: readonly PrinterConnector[] }) {
  const { t } = useTranslation();
  const k = `${K}pr.`;
  const value = savedPrinter();
  const pick = printerChoices(connectors, value, savedPrinterDevice()).find((c) => c.value === value);
  return (
    <SettingsPage.Row label={t(`${k}thisPc`)} help={t(`${k}thisPcHelp`)} labelId="set-this-pc">
      <Flex align="center" gap="2" textStyle="sm" wrap="wrap" aria-labelledby="set-this-pc" data-testid="set-this-pc-printer">
        {pick ? (
          <>
            <chakra.span fontWeight="medium">{pick.printerName}</chakra.span>
            <chakra.span color="ink.muted">{pick.deviceName}</chakra.span>
            {pick.offline && (
              <Badge size="sm" colorPalette="orange" variant="subtle">
                {t(`${k}thisPcOffline`)}
              </Badge>
            )}
          </>
        ) : (
          <chakra.span color="ink.muted">{t(`${k}thisPcNone`)}</chakra.span>
        )}
      </Flex>
    </SettingsPage.Row>
  );
}
