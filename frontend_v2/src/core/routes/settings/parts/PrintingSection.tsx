import { Badge, chakra, Flex, NativeSelect, Stack, Textarea } from "@chakra-ui/react";
import { SettingsPage } from "@wargasipil/san-ui-kit";
import { useTranslation } from "react-i18next";

import type { Paper } from "../model";
import { useConnectors, usePrintingInfo } from "../queries";
import type { SettingsForm } from "../useSettingsForm";
import { Choice, K } from "./Controls";
import { ReceiptLogoRows } from "./ReceiptLogo";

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
              <NativeSelect.Root maxW={{ md: "22rem" }}>
                <NativeSelect.Field
                  id="set-connector"
                  value={values.connector}
                  onChange={(e) => {
                    set("connector", e.currentTarget.value);
                    set("printer", "");
                  }}
                >
                  <option value="">{t(`${k}auto`)}</option>
                  {connectors.map((c) => (
                    <option key={c.deviceId} value={c.deviceId}>
                      {c.deviceName || c.deviceId}
                    </option>
                  ))}
                  {values.connector && !connectors.some((c) => c.deviceId === values.connector) && (
                    <option value={values.connector}>{values.connector}</option>
                  )}
                </NativeSelect.Field>
                <NativeSelect.Indicator />
              </NativeSelect.Root>
            </SettingsPage.Row>
            <SettingsPage.Row label={t(`${k}printer`)} help={t(`${k}printerHelp`)} htmlFor="set-printer">
              <NativeSelect.Root maxW={{ md: "22rem" }}>
                <NativeSelect.Field id="set-printer" value={values.printer} onChange={(e) => set("printer", e.currentTarget.value)}>
                  <option value="">{t(`${k}printerDefault`)}</option>
                  {withSaved(printers, values.printer).map((p) => (
                    <option key={p} value={p}>
                      {p}
                    </option>
                  ))}
                </NativeSelect.Field>
                <NativeSelect.Indicator />
              </NativeSelect.Root>
            </SettingsPage.Row>
          </>
        )}

        {mode === "usb" && (
          <SettingsPage.Row
            label={t(`${k}usbPrinter`)}
            help={local.length === 0 ? t(`${k}noLocal`) : t(`${k}usbPrinterHelp`)}
            htmlFor="set-usb"
          >
            <NativeSelect.Root maxW={{ md: "22rem" }}>
              <NativeSelect.Field
                id="set-usb"
                value={values.printer}
                onChange={(e) => {
                  set("connector", "");
                  set("printer", e.currentTarget.value);
                }}
              >
                <option value="">{t(`${k}hostDefault`)}</option>
                {withSaved(local, values.printer).map((p) => (
                  <option key={p} value={p}>
                    {p}
                  </option>
                ))}
              </NativeSelect.Field>
              <NativeSelect.Indicator />
            </NativeSelect.Root>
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
