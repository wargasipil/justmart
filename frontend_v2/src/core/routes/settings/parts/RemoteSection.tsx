import { Badge, Button, chakra, Flex, Input } from "@chakra-ui/react";
import { confirm, SettingsPage } from "@wargasipil/san-ui-kit";
import { notify } from "../../../lib/notify";
import { Trash2Icon } from "lucide-react";
import { useTranslation } from "react-i18next";

import { useClearTunnel, useTunnel } from "../queries";
import type { SettingsForm } from "../useSettingsForm";
import { errorText, K } from "./Controls";

// tunnelStatus is the one line saying why a tunnel is or is not running
// (GetTunnelSettings' source / active / restart_required).
export function tunnelStatus(s: { active: boolean; source: string; restartRequired: boolean; configured: boolean }): string {
  if (s.source === "env_off") return "statusEnvOff";
  if (s.source === "env") return "statusEnv";
  if (s.restartRequired) return "statusPending";
  if (s.active) return s.source === "config" ? "statusConfig" : "statusActive";
  return s.configured ? "statusPending" : "statusOff";
}

// RemoteSection is Pengaturan ▸ Akses jarak jauh: the Cloudflare tunnel.
// The raw token never comes back from the server, so the field takes a NEW
// token (saved with the page's Simpan) next to the saved one's masked
// preview; Hapus token clears it at once after asking. A saved change only
// starts or stops the tunnel when Justmart restarts.
export function RemoteSection({ form }: { form: SettingsForm }) {
  const { t } = useTranslation();
  const k = `${K}rm.`;
  const q = useTunnel();
  const clear = useClearTunnel();
  const { values, errors, set } = form;
  const s = q.data;
  if (!values) return null;

  return (
    <SettingsPage.Card title={t(`${K}sec.remote`)} description={t(`${k}text`)}>
      {s && !s.supported && (
        <chakra.p textStyle="sm" color="orange.fg" pb="2">
          {t(`${k}unsupported`)}
        </chakra.p>
      )}
      {s && (
        <SettingsPage.Row label={t(`${k}status`)} help={t(`${k}${tunnelStatus(s)}`)} labelId="set-tunnel-status">
          <Badge size="md" colorPalette={s.active ? "green" : "gray"} variant="subtle" aria-labelledby="set-tunnel-status">
            {s.active ? t(`${k}active`) : t(`${k}off`)}
          </Badge>
        </SettingsPage.Row>
      )}
      <SettingsPage.Row
        label={t(`${k}token`)}
        help={s?.configured ? t(`${k}tokenSaved`, { preview: s.tokenPreview }) : t(`${k}tokenHelp`)}
        htmlFor="set-token"
        error={errorText(t, errors.tunnelToken)}
      >
        <Flex gap="2" w="full" maxW={{ md: "26rem" }} flexWrap="wrap">
          <Input
            id="set-token"
            flex="1"
            minW="12rem"
            autoComplete="off"
            spellCheck={false}
            fontFamily="mono"
            placeholder={t(`${k}tokenPlaceholder`)}
            value={values.tunnelToken}
            aria-invalid={errors.tunnelToken ? true : undefined}
            onChange={(e) => set("tunnelToken", e.currentTarget.value)}
          />
          {s?.configured && (
            <Button
              variant="outline"
              colorPalette="red"
              loading={clear.isPending}
              onClick={() =>
                void confirm({
                  title: t(`${k}askClear`),
                  description: t(`${k}askClearText`),
                  destructive: true,
                  confirmLabel: t(`${k}clear`),
                  onConfirm: async () => {
                    await clear.mutateAsync();
                    notify(t(`${k}cleared`), "success", t(`${k}restart`));
                  },
                })
              }
            >
              <Trash2Icon aria-hidden="true" />
              {t(`${k}clear`)}
            </Button>
          )}
        </Flex>
      </SettingsPage.Row>
      {s?.restartRequired && (
        <chakra.p textStyle="sm" color="orange.fg" pt="2">
          {t(`${k}restart`)}
        </chakra.p>
      )}
    </SettingsPage.Card>
  );
}
