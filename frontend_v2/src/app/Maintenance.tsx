import { Box, Center, Heading, Spinner, Stack, Text } from "@chakra-ui/react";
import { DatabaseBackupIcon } from "lucide-react";
import { useEffect, useState } from "react";
import { useTranslation } from "react-i18next";

import { MAINTENANCE_EVENT, restoreStatusClient } from "../lib/maintenance";

// MaintenanceScreen covers the whole app while the owner restores a backup
// (any request answered "maintenance.restoring" opens it). It polls the
// public restore status and reloads the page once the restore is over; the
// restore signs every session out, so the reload lands on sign-in.
export function MaintenanceScreen() {
  const { t } = useTranslation();
  const [open, setOpen] = useState(false);

  useEffect(() => {
    const show = () => setOpen(true);
    window.addEventListener(MAINTENANCE_EVENT, show);
    return () => window.removeEventListener(MAINTENANCE_EVENT, show);
  }, []);

  useEffect(() => {
    if (!open) return;
    let stop = false;
    const poll = async () => {
      while (!stop) {
        await new Promise((r) => setTimeout(r, 2000));
        try {
          const st = await restoreStatusClient.getRestoreStatus({});
          if (!st.active) {
            window.location.reload();
            return;
          }
        } catch {
          // The server may be busy swapping the data: keep waiting.
        }
      }
    };
    void poll();
    return () => {
      stop = true;
    };
  }, [open]);

  if (!open) return null;
  return (
    <Box position="fixed" inset="0" zIndex="max" bg="bg" role="alertdialog" aria-modal="true" aria-labelledby="maintenance-title" data-testid="maintenance-screen">
      <Center h="full" px="6">
        <Stack gap="4" align="center" textAlign="center" maxW="28rem">
          <Box color="brand.solid">
            <DatabaseBackupIcon size={40} aria-hidden="true" />
          </Box>
          <Heading id="maintenance-title" size="lg">
            {t("v2.maintenance.title")}
          </Heading>
          <Text color="fg.muted">{t("v2.maintenance.text")}</Text>
          <Stack direction="row" gap="2" align="center" color="fg.muted" textStyle="sm">
            <Spinner size="sm" />
            <Text>{t("v2.maintenance.waiting")}</Text>
          </Stack>
        </Stack>
      </Center>
    </Box>
  );
}
