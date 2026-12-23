import { Badge, Button, chakra, HStack, IconButton, Link, Menu, Portal, Stack } from "@chakra-ui/react";
import { BusyButton, type Column, confirm, DataTable, icons, SettingsPage, useBusyAction } from "@wargasipil/san-ui-kit";
import { notify } from "../../../lib/notify";
import { DatabaseBackupIcon, DownloadIcon, RotateCcwIcon, Trash2Icon } from "lucide-react";
import { useMemo, useState } from "react";
import { useTranslation } from "react-i18next";

import type { Backup } from "@gen/backup_iface/v1/backup_pb";

import { describeError, errorCode } from "../../../lib/errors";
import { Pager } from "../../transfers/parts/Pager";
import { formatBytes } from "../model";
import { BACKUP_PAGE, downloadBackup, useBackupInfo, useBackups, useCreateBackup, useDeleteBackup } from "../queries";
import type { SettingsForm } from "../useSettingsForm";
import { backupWhen, kindLabel, reasonText } from "./backupText";
import { BackupScheduleCard } from "./BackupScheduleCard";
import { K } from "./Controls";
import { RestoreFlow } from "./RestoreFlow";

type Col = "time" | "kind" | "size" | "status" | "actions";

// Manual restore steps per deployment, for a server that cannot restore in-app.
export const MANUAL_RESTORE_URL = "https://github.com/wargasipil/justmart/blob/main/DEPLOYMENT.md#backups";

// BackupsSection is Pengaturan ▸ Cadangan (design set_1.png): the backups on
// the server (Unduh; Pulihkan and Hapus in "..."), Cadangkan sekarang, the
// daily schedule (saved with the page's unsaved bar), and the red restore
// card. A server that cannot restore in-app (Postgres without the tools or
// rights) says why and links the manual steps instead of a button.
export function BackupsSection({ form }: { form: SettingsForm }) {
  const { t, i18n: i } = useTranslation();
  const k = `${K}bk.`;
  const [page, setPage] = useState(0);
  const [restoring, setRestoring] = useState<{ open: boolean; pick?: string }>({ open: false });
  const q = useBackups(page);
  const info = useBackupInfo();
  const create = useCreateBackup();
  const del = useDeleteBackup();
  const backUp = useBusyAction(async () => {
    const res = await create.mutateAsync();
    notify(t(`${k}done`), "success", res.backup?.name);
  });
  const download = async (name: string) => {
    try {
      await downloadBackup(name);
    } catch (err) {
      notify.failed({ title: t(`${k}downloadFailed`), description: describeError(err), code: errorCode(err), error: err });
    }
  };
  const canRestore = info.data?.restore?.supported ?? false;

  const columns = useMemo<Column<Backup, Col>[]>(
    () => [
      { key: "time", header: t(`${k}colTime`), value: (b) => Number(b.createdAt), cell: (b) => backupWhen(b.createdAt, i.language), card: "title", sortable: false },
      { key: "kind", header: t(`${k}colKind`), value: (b) => kindLabel(b), cell: (b) => kindLabel(b), sortable: false },
      { key: "size", header: t(`${k}colSize`), value: (b) => Number(b.sizeBytes), cell: (b) => formatBytes(Number(b.sizeBytes)), numeric: true, sortable: false },
      {
        key: "status",
        header: t(`${k}colStatus`),
        sortable: false,
        // Only finished backups are listed (a failed one leaves no folder).
        cell: () => (
          <Badge colorPalette="green" variant="subtle">
            {t(`${k}ok`)}
          </Badge>
        ),
      },
      {
        key: "actions",
        header: "",
        sortable: false,
        width: "9rem",
        cell: (b) => (
          <HStack gap="1" justify="flex-end">
            <Button size="xs" variant="outline" onClick={() => void download(b.name)} aria-label={`${t(`${k}download`)} ${b.name}`}>
              <DownloadIcon aria-hidden="true" />
              {t(`${k}download`)}
            </Button>
            <Menu.Root>
              <Menu.Trigger asChild>
                <IconButton size="xs" variant="ghost" aria-label={t(`${k}more`, { name: b.name })}>
                  <icons.more />
                </IconButton>
              </Menu.Trigger>
              <Portal>
                <Menu.Positioner>
                  <Menu.Content>
                    {canRestore && (
                      <Menu.Item value="restore" color="red.fg" onClick={() => setRestoring({ open: true, pick: b.name })}>
                        <RotateCcwIcon aria-hidden="true" />
                        {t(`${k}restoreThis`)}
                      </Menu.Item>
                    )}
                    <Menu.Item
                      value="delete"
                      color="red.fg"
                      onClick={() =>
                        void confirm({
                          title: t(`${k}askDelete`, { name: b.name }),
                          description: t(`${k}askDeleteText`),
                          destructive: true,
                          confirmLabel: t(`${k}delete`),
                          onConfirm: async () => {
                            await del.mutateAsync(b.name);
                            notify(t(`${k}deleted`), "success");
                          },
                        })
                      }
                    >
                      <Trash2Icon aria-hidden="true" />
                      {t(`${k}delete`)}
                    </Menu.Item>
                  </Menu.Content>
                </Menu.Positioner>
              </Portal>
            </Menu.Root>
          </HStack>
        ),
      },
    ],
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [t, k, i.language, del, canRestore],
  );

  const saved = form.saved;

  return (
    <>
      <SettingsPage.Card
        title={t(`${K}sec.backups`)}
        description={
          saved
            ? saved.backupAuto
              ? t(`${k}autoText`, { time: saved.backupTime, days: saved.backupKeep })
              : t(`${k}autoOff`)
            : t(`${k}text`)
        }
        actions={
          <BusyButton size="sm" colorPalette="brand" busy={backUp.busy} onClick={() => void backUp.run()} data-testid="set-backup-now">
            <DatabaseBackupIcon aria-hidden="true" />
            {t(`${k}now`)}
          </BusyButton>
        }
      >
        {q.data && q.data.rows.length === 0 ? (
          <chakra.p textStyle="sm" color="ink.muted" py="2">
            {t(`${k}empty`)}
          </chakra.p>
        ) : (
          <DataTable.Root<Backup, Col>
            rows={q.data?.rows ?? []}
            columns={columns}
            rowKey={(b) => b.name}
            label={t(`${k}label`)}
            loading={q.isLoading}
            pageSize={BACKUP_PAGE}
          >
            <DataTable.Table />
          </DataTable.Root>
        )}
        <Pager page={page} pageSize={BACKUP_PAGE} total={q.data?.total ?? 0} onPageChange={setPage} />
      </SettingsPage.Card>

      <BackupScheduleCard form={form} />

      <SettingsPage.Card tone="danger" title={t(`${k}restoreTitle`)} description={t(`${k}restoreText`)}>
        {info.data && !canRestore ? (
          <Stack gap="2" textStyle="sm" data-testid="set-restore-unsupported">
            <chakra.p color="ink">{t(`${k}restoreUnsupported`, { reason: reasonText(info.data.restore?.reason ?? "") })}</chakra.p>
            <Link href={MANUAL_RESTORE_URL} target="_blank" rel="noreferrer" color="brand.fg">
              {t(`${k}restoreManual`)}
            </Link>
          </Stack>
        ) : (
          <HStack>
            <Button
              size="sm"
              variant="outline"
              colorPalette="red"
              disabled={!canRestore}
              onClick={() => setRestoring({ open: true })}
              data-testid="set-restore"
            >
              <RotateCcwIcon aria-hidden="true" />
              {t(`${k}restoreButton`)}
            </Button>
          </HStack>
        )}
      </SettingsPage.Card>

      <RestoreFlow open={restoring.open} initial={restoring.pick} onClose={() => setRestoring({ open: false })} />
    </>
  );
}
