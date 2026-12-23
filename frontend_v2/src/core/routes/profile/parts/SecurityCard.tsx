import { Button, chakra, Flex } from "@chakra-ui/react";
import { confirm, SettingsPage } from "@wargasipil/san-ui-kit";
import { notify } from "../../../lib/notify";
import { KeyRoundIcon, LogOutIcon } from "lucide-react";
import { useTranslation } from "react-i18next";

import { useLogoutOthers, useMySessions } from "../queries";

const K = "v2.profile.";

// SecurityCard: Ganti kata sandi (a small dialog), and the devices signed in
// with this account (live sessions) with Keluar dari semua, which asks first
// and keeps this device signed in.
export function SecurityCard({ onPassword }: { onPassword(): void }) {
  const { t } = useTranslation();
  const q = useMySessions();
  const out = useLogoutOthers();
  const devices = q.data?.count ?? 0;
  const others = q.data ? devices - (q.data.current ? 1 : 0) : 0;

  const signOutOthers = () =>
    void confirm({
      title: t(`${K}askTitle`),
      description: t(`${K}askText`, { count: others }),
      destructive: true,
      confirmLabel: t(`${K}askConfirm`),
      onConfirm: async () => {
        const res = await out.mutateAsync();
        notify(t(`${K}signedOutAll`, { count: res.revoked }), "success");
      },
    });

  return (
    <SettingsPage.Card title={t(`${K}security`)} description={t(`${K}securityText`)}>
      <SettingsPage.Row label={t(`${K}password`)} help={t(`${K}passwordHelp`)} labelId="prof-password-label">
        <Button variant="outline" size="sm" onClick={onPassword} data-testid="prof-password">
          <KeyRoundIcon aria-hidden="true" />
          {t(`${K}changePassword`)}
        </Button>
      </SettingsPage.Row>
      <SettingsPage.Row label={t(`${K}sessions`)} help={t(`${K}sessionsHelp`)} labelId="prof-sessions">
        <Flex align="center" gap="3" flexWrap="wrap">
          <chakra.span textStyle="sm" fontWeight="medium" data-testid="prof-devices">
            {q.data ? t(`${K}deviceCount`, { count: devices }) : "–"}
          </chakra.span>
          <Button variant="outline" size="sm" disabled={others < 1} loading={out.isPending} onClick={signOutOthers}>
            <LogOutIcon aria-hidden="true" />
            {t(`${K}signOutAll`)}
          </Button>
        </Flex>
      </SettingsPage.Row>
    </SettingsPage.Card>
  );
}
