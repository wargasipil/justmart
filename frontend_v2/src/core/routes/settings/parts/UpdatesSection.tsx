import { Badge, Box, Button, chakra, Flex, Link } from "@chakra-ui/react";
import { BusyButton, confirm, SettingsPage } from "@wargasipil/san-ui-kit";
import { notify } from "../../../lib/notify";
import { DownloadIcon, ExternalLinkIcon, RefreshCwIcon, Undo2Icon } from "lucide-react";
import { useState } from "react";
import { useTranslation } from "react-i18next";

import { useApplyUpdate, useForceUpdateCheck, useRevertUpdate, useUpdateInfo } from "../queries";
import { updateFailureKey } from "../model";
import { K } from "./Controls";

// UpdatesSection is Pengaturan ▸ Pembaruan (the old Settings ▸ Updates): the
// running version against the latest release, Periksa lagi, and on the
// Windows portable build Perbarui sekarang (downloaded now, installed at the
// next restart) and going back to the version before.
export function UpdatesSection() {
  const { t } = useTranslation();
  const k = `${K}up.`;
  const q = useUpdateInfo();
  const recheck = useForceUpdateCheck();
  const apply = useApplyUpdate();
  const revert = useRevertUpdate();
  const [staged, setStaged] = useState<string | null>(null);
  const [reverted, setReverted] = useState(false);
  const info = q.data;

  const update = () =>
    void confirm({
      title: t(`${k}askUpdate`, { v: info?.latestVersion }),
      description: t(`${k}askUpdateText`),
      confirmLabel: t(`${k}updateNow`),
      onConfirm: async () => {
        const res = await apply.mutateAsync();
        setStaged(res.stagedVersion);
        notify(t(`${k}staged`, { v: res.stagedVersion }), "success");
      },
    });

  const goBack = () =>
    void confirm({
      title: t(`${k}askRevert`),
      description: t(`${k}askRevertText`),
      destructive: true,
      confirmLabel: info?.backupVersion ? t(`${k}revert`, { v: info.backupVersion }) : t(`${k}revertPlain`),
      onConfirm: async () => {
        await revert.mutateAsync();
        setReverted(true);
        notify(t(`${k}reverted`), "success");
      },
    });

  return (
    <SettingsPage.Card title={t(`${K}sec.updates`)} description={t(`${k}text`)}>
      <SettingsPage.Row label={t(`${k}version`)} labelId="set-version">
        <Flex align="center" gap="3" flexWrap="wrap">
          <chakra.span fontWeight="semibold" aria-labelledby="set-version">
            {info ? (info.currentVersion === "dev" ? "dev" : t(`${K}v`, { v: info.currentVersion })) : "–"}
          </chakra.span>
          <BusyButton size="sm" variant="outline" busy={q.isFetching || recheck.isPending} onClick={() => recheck.mutate()}>
            <RefreshCwIcon aria-hidden="true" />
            {t(`${k}check`)}
          </BusyButton>
        </Flex>
      </SettingsPage.Row>

      {info && !info.enabled && (
        <chakra.p textStyle="sm" color="ink.muted" pt="2">
          {t(`${k}disabled`)}
        </chakra.p>
      )}
      {info?.enabled && !info.checked && (
        <chakra.p textStyle="sm" color="orange.fg" pt="2" data-testid="update-check-failed">
          {t(`${k}${updateFailureKey(info.failure)}`)}
        </chakra.p>
      )}

      {info?.checked && (
        <SettingsPage.Row label={t(`${k}latest`)} labelId="set-latest">
          <Flex align="center" gap="2" flexWrap="wrap">
            {info.updateAvailable ? (
              <Badge colorPalette="orange" variant="subtle">
                {t(`${k}available`, { v: info.latestVersion })}
              </Badge>
            ) : (
              <Badge colorPalette="green" variant="subtle">
                {t(`${k}upToDate`)}
              </Badge>
            )}
            {info.updateAvailable && info.canSelfApply && !staged && (
              <Button size="sm" colorPalette="brand" loading={apply.isPending} onClick={update}>
                <DownloadIcon aria-hidden="true" />
                {t(`${k}updateNow`)}
              </Button>
            )}
            {info.updateAvailable && info.releaseUrl && info.releaseNotes && (
              <Link href={info.releaseUrl} target="_blank" rel="noopener noreferrer" textStyle="sm" color="brand.fg">
                {t(`${k}openRelease`)} <ExternalLinkIcon size={14} aria-hidden="true" />
              </Link>
            )}
          </Flex>
        </SettingsPage.Row>
      )}

      {/* The github.com fallback (GitHub's API refused) brings no notes: link the release page instead. */}
      {info?.checked && info.updateAvailable && !info.releaseNotes && info.releaseUrl && (
        <Box pt="3">
          <Link href={info.releaseUrl} target="_blank" rel="noopener noreferrer" textStyle="sm" color="brand.fg">
            {t(`${k}notesLink`)} <ExternalLinkIcon size={14} aria-hidden="true" />
          </Link>
        </Box>
      )}

      {info?.checked && info.updateAvailable && info.releaseNotes && (
        <Box pt="3">
          <chakra.div textStyle="sm" fontWeight="medium" mb="1">
            {t(`${k}notes`)}
          </chakra.div>
          <Box bg="bg.subtle" borderWidth="1px" rounded="md" p="3" maxH="240px" overflowY="auto" whiteSpace="pre-wrap" textStyle="sm">
            {info.releaseNotes}
          </Box>
        </Box>
      )}

      {staged && (
        <chakra.p textStyle="sm" color="green.fg" pt="2">
          {t(`${k}staged`, { v: staged })}
        </chakra.p>
      )}
      {info?.canRevert && !reverted && (
        <Box pt="3">
          <Button size="sm" variant="outline" colorPalette="orange" loading={revert.isPending} onClick={goBack}>
            <Undo2Icon aria-hidden="true" />
            {info.backupVersion ? t(`${k}revert`, { v: info.backupVersion }) : t(`${k}revertPlain`)}
          </Button>
        </Box>
      )}
      {reverted && (
        <chakra.p textStyle="sm" color="green.fg" pt="2">
          {t(`${k}reverted`)}
        </chakra.p>
      )}
    </SettingsPage.Card>
  );
}
