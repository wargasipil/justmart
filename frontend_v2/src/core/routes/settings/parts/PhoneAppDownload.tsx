import { Box, Button, chakra, Clipboard, Flex, IconButton, Link, Stack, Text } from "@chakra-ui/react";
import { BusyButton, SettingsPage } from "@wargasipil/san-ui-kit";
import { DownloadIcon, ExternalLinkIcon, RefreshCwIcon } from "lucide-react";
import { useTranslation } from "react-i18next";

import { updateFailureKey } from "../model";
import { phoneDownloadLink, phoneQrMarkup } from "../phoneApp";
import { usePhoneAppRecheck, usePhoneAppUpdate } from "../queries";
import { K } from "./Controls";

// PhoneAppDownload is the second card of Pengaturan ▸ Aplikasi HP (card
// JMF17): the newest Justmart phone app (GitHub app-vX.Y.Z, or the APK copy
// in the shop's install folder), its download link and a QR of that link, so
// the owner hands the app to staff (their phone camera opens the link).
// base = the address phones reach this server on (the chosen LAN address
// first), used when the link is the server's own copy.
export function PhoneAppDownload({ base }: { base: string }) {
  const { t, i18n } = useTranslation();
  const k = `${K}ph.`;
  const q = usePhoneAppUpdate();
  const recheck = usePhoneAppRecheck();
  const info = q.data;
  const link = phoneDownloadLink(info, base);
  const qr = phoneQrMarkup(link);
  const date =
    info && info.publishedAt > 0n
      ? new Intl.DateTimeFormat(i18n.language, { day: "numeric", month: "short", year: "numeric" }).format(new Date(Number(info.publishedAt) * 1000))
      : "";

  return (
    <SettingsPage.Card title={t(`${k}appTitle`)} description={t(`${k}appText`)}>
      <Flex gap="5" direction={{ base: "column", md: "row" }} align={{ base: "center", md: "flex-start" }} pb="2" data-testid="phone-app-card">
        {qr ? (
          <Box
            role="img"
            aria-label={t(`${k}appQrLabel`)}
            data-testid="phone-app-qr"
            data-link={link}
            flexShrink={0}
            w="180px"
            h="180px"
            borderWidth="1px"
            borderRadius="md"
            overflow="hidden"
            bg="white"
            css={{ "& svg": { width: "100%", height: "100%", display: "block" } }}
            dangerouslySetInnerHTML={{ __html: qr }}
          />
        ) : (
          <Box
            flexShrink={0}
            w="180px"
            h="180px"
            borderWidth="1px"
            borderStyle="dashed"
            borderRadius="md"
            display="flex"
            alignItems="center"
            justifyContent="center"
            p="3"
            data-testid="phone-app-noqr"
          >
            <Text textStyle="xs" color="fg.muted" textAlign="center">
              {info && !info.enabled ? t(`${k}appDisabled`) : t(`${k}appNone`)}
            </Text>
          </Box>
        )}
        <Stack gap="3" flex="1" minW="0" w="full">
          <Box>
            <Text textStyle="xs" color="fg.muted">
              {t(`${k}appLatest`)}
            </Text>
            <Flex align="center" gap="2" flexWrap="wrap">
              <Text fontWeight="semibold" data-testid="phone-app-version">
                {info?.latestVersion ? t(`${K}v`, { v: info.latestVersion }) : "–"}
              </Text>
              {date && (
                <Text textStyle="sm" color="fg.muted">
                  {t(`${k}appReleased`, { date })}
                </Text>
              )}
              {info?.releaseUrl && (
                <Link href={info.releaseUrl} target="_blank" rel="noreferrer" textStyle="sm" colorPalette="brand" variant="underline">
                  {t(`${K}up.notesLink`)}
                  <ExternalLinkIcon aria-hidden="true" />
                </Link>
              )}
            </Flex>
          </Box>
          {info?.latestVersion && (
            <Box>
              <Text textStyle="xs" color="fg.muted">
                {t(`${k}appFrom`)}
              </Text>
              <Text textStyle="sm" data-testid="phone-app-source">
                {info.downloadOnServer ? t(`${k}appFromServer`) : t(`${k}appFromGitHub`)}
              </Text>
            </Box>
          )}
          {link && (
            <Box>
              <Text textStyle="xs" color="fg.muted" mb="1">
                {t(`${k}appLink`)}
              </Text>
              <Flex
                align="center"
                gap="1"
                borderWidth="1px"
                borderRadius="md"
                ps="3"
                pe="1"
                py="0.5"
                bg="bg.subtle"
                maxW={{ base: "full", md: "30rem" }}
                w="full"
              >
                <chakra.span fontFamily="mono" textStyle="sm" flex="1" minW="0" wordBreak="break-all" data-testid="phone-app-link">
                  {link}
                </chakra.span>
                <Clipboard.Root value={link}>
                  <Clipboard.Trigger asChild>
                    <IconButton variant="ghost" size="xs" aria-label={t(`${k}copy`, { what: t(`${k}appLink`) })}>
                      <Clipboard.Indicator />
                    </IconButton>
                  </Clipboard.Trigger>
                </Clipboard.Root>
              </Flex>
            </Box>
          )}
          {info?.enabled && !info.checked && (
            <chakra.p textStyle="sm" color="orange.fg" data-testid="phone-app-failed">
              {t(`${K}up.${updateFailureKey(info.failure)}`)}
            </chakra.p>
          )}
          {info?.latestVersion && !info.serverCopyVersion && (
            <Text textStyle="xs" color="fg.muted" data-testid="phone-app-copy-hint">
              {t(`${k}appCopyHint`, { v: info.latestVersion })}
            </Text>
          )}
          <Flex gap="2" flexWrap="wrap">
            {link && (
              <Button asChild variant="outline" size="sm">
                <a href={link} data-testid="phone-app-download">
                  <DownloadIcon aria-hidden="true" />
                  {t(`${k}appDownload`)}
                </a>
              </Button>
            )}
            <BusyButton
              size="sm"
              variant="outline"
              busy={q.isFetching || recheck.isPending}
              onClick={() => recheck.mutate()}
              data-testid="phone-app-check"
            >
              <RefreshCwIcon aria-hidden="true" />
              {t(`${k}appCheck`)}
            </BusyButton>
          </Flex>
        </Stack>
      </Flex>
    </SettingsPage.Card>
  );
}
