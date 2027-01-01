import { Alert, Box, Button, chakra, Clipboard, Flex, IconButton, Input, Link, Stack, Text } from "@chakra-ui/react";
import { SettingsPage } from "@wargasipil/san-ui-kit";
import { useEffect, useState } from "react";
import { useTranslation } from "react-i18next";

import { ChoiceSelect } from "../../../components/ChoiceSelect";
import { describeError } from "../../../lib/errors";
import { notify } from "../../../lib/notify";
import { chosenLan, phoneDownloadBase, phonePayload, phoneQrMarkup } from "../phoneApp";
import { usePhoneApp, useSetPhoneRemote } from "../queries";
import { K } from "./Controls";
import { PhoneAppDownload } from "./PhoneAppDownload";

// CopyButton copies one address (Chakra Clipboard; the icon turns into a
// check for a moment).
function CopyButton({ value, label }: { value: string; label: string }) {
  return (
    <Clipboard.Root value={value}>
      <Clipboard.Trigger asChild>
        <IconButton variant="ghost" size="xs" aria-label={label} title={label}>
          <Clipboard.Indicator />
        </IconButton>
      </Clipboard.Trigger>
    </Clipboard.Root>
  );
}

// Address shows one address in monospace with its copy button.
function Address({ value, copyLabel, testId }: { value: string; copyLabel: string; testId: string }) {
  return (
    <Flex
      align="center"
      gap="1"
      borderWidth="1px"
      borderRadius="md"
      ps="3"
      pe="1"
      py="0.5"
      bg="bg.subtle"
      maxW={{ base: "full", md: "22rem" }}
      w="full"
    >
      <chakra.span fontFamily="mono" textStyle="sm" flex="1" minW="0" wordBreak="break-all" data-testid={testId}>
        {value}
      </chakra.span>
      <CopyButton value={value} label={copyLabel} />
    </Flex>
  );
}

// PhoneAppSection is Pengaturan ▸ Aplikasi HP (card JMF-QR, mockup
// jmf_server_1 frame 7): the QR the Justmart phone app scans to save this
// shop's server, the shop name, the LAN address (a choice when the PC has
// several; the QR follows it), the remote address (saved with its own button),
// and a warning when the server listens on 127.0.0.1 only. The QR never
// carries a password or token (docs/mobile-app.md). Below it, the app itself
// (card JMF17): the newest version, its download link and a QR of the link.
export function PhoneAppSection({ onOpenRemote }: { onOpenRemote(): void }) {
  const { t } = useTranslation();
  const k = `${K}ph.`;
  const q = usePhoneApp();
  const save = useSetPhoneRemote();
  const info = q.data;
  const [ip, setIp] = useState("");
  const [remote, setRemote] = useState("");
  const [error, setError] = useState<string>();

  // The field starts from what is saved, and again after a save.
  const saved = info?.remoteUrl ?? "";
  useEffect(() => {
    setRemote(saved);
    setError(undefined);
  }, [saved]);

  if (!info) return null;
  const lan = chosenLan(info, ip);
  const payload = phonePayload(info, ip);
  const qr = phoneQrMarkup(payload);
  const dirty = remote.trim() !== saved;

  const submit = async () => {
    setError(undefined);
    try {
      const r = await save.mutateAsync(remote);
      setRemote(r.remoteUrl);
      notify(t(r.remoteUrl ? `${k}saved` : `${k}cleared`), "success");
    } catch (err) {
      setError(describeError(err));
    }
  };

  return (
    <>
      {!info.lanReachable && (
        <Alert.Root status="warning" data-testid="phone-loopback">
          <Alert.Indicator />
          <Alert.Title fontWeight="normal">{t(`${k}loopback`, { key: "server.host" })}</Alert.Title>
        </Alert.Root>
      )}
      <SettingsPage.Card title={t(`${K}sec.phone`)} description={t(`${k}text`)}>
        <Flex gap="5" direction={{ base: "column", md: "row" }} align={{ base: "center", md: "flex-start" }} pb="2">
          {qr ? (
            <Box
              role="img"
              aria-label={t(`${k}qrLabel`)}
              data-testid="phone-qr"
              data-payload={payload}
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
              data-testid="phone-noqr"
            >
              <Text textStyle="xs" color="fg.muted" textAlign="center">
                {t(`${k}noQr`)}
              </Text>
            </Box>
          )}
          <Stack gap="3" flex="1" minW="0" w="full">
            <Box>
              <Text textStyle="xs" color="fg.muted">
                {t(`${k}shop`)}
              </Text>
              <Text fontWeight="semibold" data-testid="phone-shop">
                {info.shopName}
              </Text>
            </Box>
            <Box>
              <Text textStyle="xs" color="fg.muted" mb="1" id="phone-lan-label">
                {t(`${k}lan`)}
              </Text>
              {info.lanAddresses.length > 1 && (
                <ChoiceSelect
                  mb="2"
                  maxW={{ md: "22rem" }}
                  ariaLabel={t(`${k}lanPick`)}
                  testId="phone-lan-pick"
                  value={lan?.ip ?? ""}
                  onChange={setIp}
                  items={info.lanAddresses.map((a) => ({
                    value: a.ip,
                    label: a.ip,
                    hint: a.preferred ? `${a.interfaceName} · ${t(`${k}preferred`)}` : a.interfaceName,
                  }))}
                />
              )}
              {lan ? (
                <Address value={lan.url} copyLabel={t(`${k}copy`, { what: t(`${k}lanPick`) })} testId="phone-lan" />
              ) : (
                <Text textStyle="sm" color="fg.muted" data-testid="phone-lan">
                  {t(`${k}lanNone`)}
                </Text>
              )}
            </Box>
            <Box>
              <chakra.label htmlFor="phone-remote" display="block" textStyle="xs" color="fg.muted" mb="1">
                {t(`${k}remote`)}
              </chakra.label>
              <Flex gap="2" flexWrap="wrap" align="flex-start">
                <Input
                  id="phone-remote"
                  flex="1"
                  minW="12rem"
                  maxW={{ md: "22rem" }}
                  fontFamily="mono"
                  autoComplete="off"
                  spellCheck={false}
                  inputMode="url"
                  placeholder={t(`${k}remotePlaceholder`)}
                  value={remote}
                  aria-invalid={error ? true : undefined}
                  aria-describedby="phone-remote-help"
                  onChange={(e) => setRemote(e.currentTarget.value)}
                  onKeyDown={(e) => {
                    if (e.key === "Enter" && dirty) void submit();
                  }}
                />
                {saved && !dirty && <CopyButton value={saved} label={t(`${k}copy`, { what: t(`${k}remote`) })} />}
                {dirty && (
                  <Button variant="outline" loading={save.isPending} onClick={() => void submit()} data-testid="phone-remote-save">
                    {t(`${k}save`)}
                  </Button>
                )}
              </Flex>
              {error ? (
                <Text textStyle="xs" color="fg.error" mt="1" role="alert" data-testid="phone-remote-error">
                  {error}
                </Text>
              ) : (
                <Text textStyle="xs" color="fg.muted" mt="1" id="phone-remote-help">
                  {saved ? (
                    t(`${k}remoteHelp`)
                  ) : (
                    <>
                      {t(`${k}remoteNone`)}{" "}
                      <Link asChild colorPalette="brand" variant="underline">
                        <button type="button" onClick={onOpenRemote} data-testid="phone-open-remote">
                          {t(`${k}remoteLink`)}
                        </button>
                      </Link>
                      .
                    </>
                  )}
                </Text>
              )}
            </Box>
          </Stack>
        </Flex>
      </SettingsPage.Card>
      <PhoneAppDownload base={phoneDownloadBase(info, ip, window.location.origin)} />
    </>
  );
}
