import { Badge, Box, Button, chakra, Flex, Link, Progress } from "@chakra-ui/react";
import { BusyButton, confirm, SettingsPage } from "@wargasipil/san-ui-kit";
import { notify } from "../../../lib/notify";
import { DownloadIcon, ExternalLinkIcon, RefreshCwIcon, RotateCcwIcon, Undo2Icon } from "lucide-react";
import { useState } from "react";
import { useTranslation } from "react-i18next";

import { UpdateDownloadState, type UpdateDownload } from "@gen/settings_iface/v1/settings_pb";

import { useApplyUpdate, useForceUpdateCheck, useRevertUpdate, useUpdateInfo } from "../queries";
import { downloadFailureKey, downloadPercent, downloadRunning, formatMB, updateFailureKey } from "../model";
import { K } from "./Controls";

// UpdatesSection is Pengaturan ▸ Pembaruan (the old Settings ▸ Updates): the
// running version against the latest release, Periksa lagi, and on the
// Windows portable build Perbarui sekarang (downloaded now, installed at the
// next restart) and going back to the version before.
//
// Since v2.0.2 (card P5) the download runs on the server in the background:
// Perbarui sekarang returns at once, this page polls the progress once a
// second while it runs (the bell does not), and a failure says why with
// Coba lagi.
export function UpdatesSection() {
  const { t } = useTranslation();
  const k = `${K}up.`;
  const q = useUpdateInfo(true, true);
  const recheck = useForceUpdateCheck();
  const apply = useApplyUpdate();
  const revert = useRevertUpdate();
  const [reverted, setReverted] = useState(false);
  const info = q.data;
  const dl = info?.download;
  const running = downloadRunning(dl);
  const staged = dl?.state === UpdateDownloadState.STAGED ? dl.version : null;
  const failed = dl?.state === UpdateDownloadState.FAILED;

  const start = () =>
    apply.mutate(undefined, {
      onSuccess: (res) => {
        if (res.stagedVersion) notify(t(`${k}staged`, { v: res.stagedVersion }), "success");
      },
    });

  const update = () =>
    void confirm({
      title: t(`${k}askUpdate`, { v: info?.latestVersion }),
      description: t(`${k}askUpdateText`),
      confirmLabel: t(`${k}updateNow`),
      onConfirm: async () => {
        const res = await apply.mutateAsync();
        if (res.stagedVersion) notify(t(`${k}staged`, { v: res.stagedVersion }), "success");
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
          <BusyButton size="sm" variant="outline" busy={(q.isFetching && !running) || recheck.isPending} onClick={() => recheck.mutate()}>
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
            {info.updateAvailable && info.canSelfApply && !staged && !running && !failed && (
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

      {running && dl && <DownloadProgress dl={dl} />}

      {failed && dl && (
        <Flex pt="3" gap="3" align="center" flexWrap="wrap" data-testid="update-download-failed">
          <chakra.p textStyle="sm" color="orange.fg" flex="1" minW="0">
            {t(`${k}${downloadFailureKey(dl.failure)}`)}
          </chakra.p>
          {info?.canSelfApply && (
            <Button size="sm" variant="outline" loading={apply.isPending} onClick={start}>
              <RotateCcwIcon aria-hidden="true" />
              {t(`${k}retry`)}
            </Button>
          )}
        </Flex>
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
        <chakra.p textStyle="sm" color="green.fg" pt="2" data-testid="update-staged">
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

// DownloadProgress: the bar with MB done / total while the server downloads,
// then "checking the file" while it reads the sha256.
function DownloadProgress({ dl }: { dl: UpdateDownload }) {
  const { t, i18n } = useTranslation();
  const k = `${K}up.`;
  const verifying = dl.state === UpdateDownloadState.VERIFYING;
  const known = dl.bytesTotal > 0n;
  const pct = verifying ? 100 : downloadPercent(dl);
  const label = verifying
    ? t(`${k}verifying`, { v: dl.version })
    : known
      ? t(`${k}downloading`, { v: dl.version, done: formatMB(dl.bytesDone, i18n.language), total: formatMB(dl.bytesTotal, i18n.language) })
      : t(`${k}downloadingNoTotal`, { v: dl.version, done: formatMB(dl.bytesDone, i18n.language) });
  return (
    <Box pt="3" data-testid="update-download">
      <Flex justify="space-between" gap="3" mb="1.5" textStyle="sm">
        <chakra.span data-testid="update-download-text">{label}</chakra.span>
        {known && !verifying && <chakra.span color="ink.muted">{Math.floor(pct)}%</chakra.span>}
      </Flex>
      <Progress.Root value={known || verifying ? pct : null} size="sm" colorPalette="brand">
        {/* The track carries role=progressbar; name it (Ark's default name is the percentage). */}
        <Progress.Track aria-label={t(`${k}progressLabel`)}>
          <Progress.Range />
        </Progress.Track>
      </Progress.Root>
      <chakra.p textStyle="xs" color="ink.muted" pt="1.5">
        {dl.attempt > 1 ? t(`${k}retrying`, { n: dl.attempt }) : t(`${k}downloadKeepsGoing`)}
      </chakra.p>
    </Box>
  );
}
