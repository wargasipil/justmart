import { Button, chakra, CloseButton, Dialog, HStack, Portal, RadioGroup, Spinner, Stack } from "@chakra-ui/react";
import { confirm } from "@wargasipil/san-ui-kit";
import { notify } from "../../../lib/notify";
import { CheckCircle2Icon, CircleIcon, UploadIcon } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { useTranslation } from "react-i18next";

import { RestoreStep } from "@gen/backup_iface/v1/backup_pb";

import { backupClient } from "../../../lib/clients";
import { describeError, errorCode } from "../../../lib/errors";
import { restoreStatusClient, setRestoringHere } from "../../../lib/maintenance";
import { clearTokens } from "../../../lib/transport";
import { useBranding } from "../../../queries/settings";
import { restoreSteps, shopNameToType, stepState } from "../model";
import { useBackups, useUploadBackup } from "../queries";
import { backupWhen, kindLabel } from "./backupText";
import { K } from "./Controls";

type Phase = "pick" | "run" | "done" | "failed";

// RestoreFlow is "Pulihkan dari cadangan": pick a backup (or upload a file),
// confirm by typing the shop name, then the restore's progress, then a
// reload to the sign-in page (the restore signs everyone out).
export function RestoreFlow({ open, initial, onClose }: { open: boolean; initial?: string; onClose(): void }) {
  const { t, i18n } = useTranslation();
  const k = `${K}bk.`;
  const [phase, setPhase] = useState<Phase>("pick");
  const [picked, setPicked] = useState<string | undefined>(initial);
  const [step, setStep] = useState<RestoreStep>(RestoreStep.UNSPECIFIED);
  const [error, setError] = useState("");
  const backups = useBackups(0);
  const upload = useUploadBackup();
  const file = useRef<HTMLInputElement>(null);
  const { appTitle } = useBranding();
  const shopName = shopNameToType(appTitle);

  // Every opening starts at the list, on the row it was opened from.
  useEffect(() => {
    if (!open) return;
    setPhase("pick");
    setPicked(initial);
    setError("");
    setStep(RestoreStep.UNSPECIFIED);
  }, [open, initial]);

  const rows = backups.data?.rows ?? [];
  const pickedRow = rows.find((b) => b.name === picked);

  const onUpload = async (f: File | undefined) => {
    if (!f) return;
    try {
      const res = await upload.mutateAsync(f);
      setPicked(res.backup?.name);
      notify(t(`${k}uploaded`), "success", res.backup?.name);
    } catch (err) {
      notify.failed({ title: t(`${k}uploadFailed`), description: describeError(err), code: errorCode(err), error: err });
    } finally {
      if (file.current) file.current.value = "";
    }
  };

  const run = async (name: string) => {
    setPhase("run");
    setRestoringHere(true);
    let polling = true;
    void (async () => {
      while (polling) {
        try {
          const st = await restoreStatusClient.getRestoreStatus({});
          if (st.active) setStep(st.step);
        } catch {
          // keep polling
        }
        await new Promise((r) => setTimeout(r, 500));
      }
    })();
    try {
      await backupClient.restoreBackup({ name, confirm: shopName });
      polling = false;
      setPhase("done");
      // Every session (this one too) is signed out: go to sign-in.
      setTimeout(signIn, 2500);
    } catch (err) {
      polling = false;
      setRestoringHere(false);
      setError(describeError(err));
      setPhase("failed");
    }
  };

  const next = async () => {
    if (!picked) return;
    const when = pickedRow ? backupWhen(pickedRow.createdAt, i18n.language) : picked;
    onClose();
    const ok = await confirm({
      title: t(`${k}askTitle`, { when }),
      description: t(`${k}askText`),
      destructive: true,
      confirmText: shopName,
      confirmLabel: t(`${k}askConfirm`),
    });
    if (ok) void run(picked);
  };

  return (
    <>
      <Dialog.Root open={open} onOpenChange={(d) => !d.open && onClose()} placement="center" size="md">
        <Portal>
          <Dialog.Backdrop />
          <Dialog.Positioner>
            <Dialog.Content data-testid="restore-pick">
              <Dialog.Header>
                <Dialog.Title>{t(`${k}pickTitle`)}</Dialog.Title>
              </Dialog.Header>
              <Dialog.CloseTrigger asChild>
                <CloseButton size="sm" />
              </Dialog.CloseTrigger>
              <Dialog.Body>
                <Stack gap="3">
                  <chakra.p textStyle="sm" color="ink.muted">
                    {t(`${k}pickText`)}
                  </chakra.p>
                  <RadioGroup.Root
                    value={picked ?? null}
                    onValueChange={(d) => setPicked(d.value ?? undefined)}
                    aria-label={t(`${k}pickLabel`)}
                    maxH="18rem"
                    overflowY="auto"
                  >
                    <Stack gap="0">
                      {rows.map((b) => (
                        <RadioGroup.Item key={b.name} value={b.name} py="2" borderTopWidth="1px" borderColor="border" w="full">
                          <RadioGroup.ItemHiddenInput />
                          <RadioGroup.ItemIndicator />
                          <RadioGroup.ItemText flex="1" minW="0">
                            <HStack justify="space-between" gap="2">
                              <chakra.span fontWeight="medium">{backupWhen(b.createdAt, i18n.language)}</chakra.span>
                              <chakra.span color="ink.muted" textStyle="sm" truncate>
                                {kindLabel(b)}
                              </chakra.span>
                            </HStack>
                          </RadioGroup.ItemText>
                        </RadioGroup.Item>
                      ))}
                      {rows.length === 0 && (
                        <chakra.p textStyle="sm" color="ink.muted">
                          {t(`${k}empty`)}
                        </chakra.p>
                      )}
                    </Stack>
                  </RadioGroup.Root>
                  <input
                    ref={file}
                    type="file"
                    accept=".sqlite,.gz,.sql"
                    hidden
                    data-testid="restore-upload-input"
                    onChange={(e) => void onUpload(e.currentTarget.files?.[0])}
                  />
                  <HStack>
                    <Button size="sm" variant="outline" loading={upload.isPending} onClick={() => file.current?.click()}>
                      <UploadIcon aria-hidden="true" />
                      {t(`${k}upload`)}
                    </Button>
                  </HStack>
                </Stack>
              </Dialog.Body>
              <Dialog.Footer>
                <Button variant="outline" onClick={onClose}>
                  {t(`${k}cancel`)}
                </Button>
                <Button colorPalette="red" disabled={!picked} onClick={() => void next()} data-testid="restore-next">
                  {t(`${k}next`)}
                </Button>
              </Dialog.Footer>
            </Dialog.Content>
          </Dialog.Positioner>
        </Portal>
      </Dialog.Root>

      <Dialog.Root
        open={phase !== "pick"}
        onOpenChange={(d) => {
          if (!d.open && phase === "failed") setPhase("pick");
        }}
        closeOnEscape={phase === "failed"}
        closeOnInteractOutside={false}
        placement="center"
        size="sm"
      >
        <Portal>
          <Dialog.Backdrop />
          <Dialog.Positioner>
            <Dialog.Content data-testid="restore-progress" aria-live="polite">
              <Dialog.Header>
                <Dialog.Title>
                  {phase === "done" ? t(`${k}doneTitle`) : phase === "failed" ? t(`${k}failedTitle`) : t(`${k}progressTitle`)}
                </Dialog.Title>
              </Dialog.Header>
              <Dialog.Body>
                {phase === "failed" ? (
                  <chakra.p color="red.fg">{error}</chakra.p>
                ) : (
                  <Stack gap="2" as="ol" listStyleType="none" m="0" p="0">
                    {restoreSteps.map((s) => {
                      const state = stepState(step, s, phase === "done");
                      return (
                        <HStack as="li" key={s} gap="2" color={state === "todo" ? "ink.muted" : "ink"}>
                          {state === "done" ? (
                            <CheckCircle2Icon size={16} color="var(--chakra-colors-green-fg)" aria-hidden="true" />
                          ) : state === "active" ? (
                            <Spinner size="xs" />
                          ) : (
                            <CircleIcon size={16} aria-hidden="true" />
                          )}
                          <chakra.span textStyle="sm">{t(`${k}step.${s}`)}</chakra.span>
                        </HStack>
                      );
                    })}
                    {phase === "done" && (
                      <chakra.p textStyle="sm" color="ink.muted" pt="2">
                        {t(`${k}doneText`)}
                      </chakra.p>
                    )}
                  </Stack>
                )}
              </Dialog.Body>
              {phase !== "run" && (
                <Dialog.Footer>
                  {phase === "done" ? (
                    <Button colorPalette="brand" onClick={signIn}>
                      {t(`${k}signIn`)}
                    </Button>
                  ) : (
                    <Button variant="outline" onClick={() => setPhase("pick")}>
                      {t(`${k}close`)}
                    </Button>
                  )}
                </Dialog.Footer>
              )}
            </Dialog.Content>
          </Dialog.Positioner>
        </Portal>
      </Dialog.Root>
    </>
  );
}

function signIn() {
  clearTokens();
  setRestoringHere(false);
  window.location.assign("/login");
}
