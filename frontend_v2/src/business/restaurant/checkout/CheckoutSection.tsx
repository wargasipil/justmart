import { Group, Input, InputAddon } from "@chakra-ui/react";
import { formatMoney, SettingsPage } from "@wargasipil/san-ui-kit";
import { notify } from "../../../core/lib/notify";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useEffect, useMemo, useState } from "react";
import { useTranslation } from "react-i18next";

import { CounterFlow } from "@gen/settings_iface/v1/settings_pb";

import { settingsClient } from "../../../core/lib/clients";
import { describeError, errorCode } from "../../../core/lib/errors";
import { Choice } from "../../../core/routes/settings/parts/Controls";
import { bpFromRate, changesOf, type CheckoutValues, type Flow, rateFromBp, sampleService } from "./model";

const P = "pack.restaurant.checkout.";
// The Kasir reads the same settings under this key (core pos queries).
const KEY = ["pos", "checkout"] as const;

// CheckoutSection is Pengaturan ▸ Servis & pembayaran (card R3, mockup
// resto_settings_1 "Alur kasir"): the service charge (Servis, the shop's own
// income "Pendapatan servis", never a tax) and the counter flow: Bayar dulu
// (pay, then the ticket goes to the kitchen: a kedai kopi) or Bayar nanti
// (Kirim ke dapur first; unpaid orders wait in the Kasir's Belum bayar tab).
// Saved with its own unsaved bar, like core's sections.
export function CheckoutSection() {
  const { t, i18n } = useTranslation();
  const lang = i18n.language === "en" ? "en" : "id";
  const qc = useQueryClient();
  const q = useQuery({ queryKey: KEY, queryFn: async () => (await settingsClient.getCheckoutSettings({})).settings });
  const saved = useMemo<CheckoutValues | null>(
    () =>
      q.data
        ? { rate: rateFromBp(q.data.serviceChargeBp, lang), flow: q.data.counterFlow === CounterFlow.PAY_LATER ? "payLater" : "payFirst" }
        : null,
    [q.data, lang],
  );
  const [values, setValues] = useState<CheckoutValues | null>(null);
  useEffect(() => setValues(saved), [saved]);
  const save = useMutation({
    mutationFn: async (v: CheckoutValues) =>
      (
        await settingsClient.setCheckoutSettings({
          settings: { serviceChargeBp: bpFromRate(v.rate) ?? 0, counterFlow: v.flow === "payLater" ? CounterFlow.PAY_LATER : CounterFlow.PAY_FIRST },
        })
      ).settings,
    onSuccess: (s) => {
      qc.setQueryData(KEY, s);
      notify(t(`${P}saved`), "success");
    },
    onError: (err) => notify.failed({ title: t(`${P}saveFailed`), description: describeError(err), code: errorCode(err), error: err }),
  });

  if (!values || !saved) return null;
  const bp = bpFromRate(values.rate);
  const changes = changesOf(saved, values);
  const flows: { value: Flow; label: string }[] = [
    { value: "payFirst", label: t(`${P}payFirst`) },
    { value: "payLater", label: t(`${P}payLater`) },
  ];
  return (
    <>
      <SettingsPage.Card title={t(`${P}serviceTitle`)} description={t(`${P}serviceText`)}>
        <SettingsPage.Row
          label={t(`${P}rate`)}
          help={bp !== null && bp > 0 ? t(`${P}rateSample`, { amount: formatMoney(sampleService(bp), lang) }) : t(`${P}rateHelp`)}
          htmlFor="set-service"
          error={bp === null ? t(`${P}rateInvalid`) : undefined}
        >
          <Group attached maxW={{ md: "9rem" }} w="full">
            <Input
              id="set-service"
              inputMode="decimal"
              value={values.rate}
              placeholder="0"
              aria-invalid={bp === null ? true : undefined}
              onChange={(e) => setValues({ ...values, rate: e.currentTarget.value })}
              data-testid="set-service"
            />
            <InputAddon>%</InputAddon>
          </Group>
        </SettingsPage.Row>
      </SettingsPage.Card>
      <SettingsPage.Card title={t(`${P}flowTitle`)} description={t(`${P}flowText`)}>
        <SettingsPage.Row label={t(values.flow === "payLater" ? `${P}payLaterLong` : `${P}payFirstLong`)} labelId="set-flow">
          <Choice<Flow> value={values.flow} items={flows} onChange={(flow) => setValues({ ...values, flow })} labelledBy="set-flow" />
        </SettingsPage.Row>
      </SettingsPage.Card>
      <SettingsPage.UnsavedBar
        count={changes}
        onDiscard={() => setValues(saved)}
        onSave={() => {
          if (bp === null) {
            notify(t(`${P}rateInvalid`), "warning");
            return;
          }
          save.mutate(values);
        }}
      />
    </>
  );
}
