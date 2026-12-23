import { Box, Button, chakra, Flex, HStack, IconButton, Image, Menu, Portal, Stack } from "@chakra-ui/react";
import { confirm, icons, SettingsPage } from "@wargasipil/san-ui-kit";
import { notify } from "../../../lib/notify";
import { ImageIcon, RefreshCwIcon, Trash2Icon, UploadIcon } from "lucide-react";
import { useRef, useState } from "react";
import { useTranslation } from "react-i18next";

import { describeError, errorCode } from "../../../lib/errors";
import { checkLogoFile, logoPreview, MAX_LOGO_BYTES } from "../model";
import { previewLogo } from "../queries";
import type { SettingsForm } from "../useSettingsForm";
import { errorText, K, Toggle } from "./Controls";

let pickSeq = 0;

// ReceiptLogoRows are the logo rows of Pengaturan ▸ Pencetakan ▸ Struk (card
// CF1): one logo for the whole shop, printed in black and white above the
// header. Picking a file asks the server for a dry run, so the preview is the
// exact 1-bit image the printer gets, drawn on a strip of paper as wide as
// the chosen paper (half size). Ganti / Hapus / the switch wait for Simpan
// like the rest of the page.
export function ReceiptLogoRows({ form }: { form: SettingsForm }) {
  const { t } = useTranslation();
  const k = `${K}pr.`;
  const { values, set } = form;
  const input = useRef<HTMLInputElement>(null);
  const [busy, setBusy] = useState(false);
  if (!values) return null;
  const logo = values.logo;
  const mb = Math.round(MAX_LOGO_BYTES / (1024 * 1024));

  const pick = async (file: File | undefined) => {
    if (!file) return;
    const bad = checkLogoFile(file);
    if (bad) {
      notify.failed({ title: t(`${k}logoFailed`), description: errorText(t, bad) });
      return;
    }
    setBusy(true);
    try {
      const draft = await previewLogo(file, ++pickSeq);
      if (!values.logo) set("logoOn", true); // a first logo prints
      set("logo", draft);
    } catch (err) {
      notify.failed({ title: t(`${k}logoFailed`), description: describeError(err), code: errorCode(err), error: err });
    } finally {
      setBusy(false);
      if (input.current) input.current.value = "";
    }
  };

  const preview = logo ? logoPreview(values.paper, logo) : null;
  const firstHeader = values.header.split("\n").find((l) => l.trim() !== "") ?? "";

  return (
    <>
      <SettingsPage.Row label={t(`${k}logo`)} help={t(`${k}logoHelp`, { mb })} labelId="set-logo">
        <Stack gap="3" align="flex-start" aria-labelledby="set-logo" w="full">
          <chakra.input
            ref={input}
            type="file"
            accept="image/png,image/jpeg"
            display="none"
            data-testid="logo-file"
            aria-label={t(`${k}logoPick`)}
            onChange={(e) => void pick(e.currentTarget.files?.[0])}
          />
          {preview ? (
            <Box
              data-testid="logo-preview"
              bg="white"
              borderWidth="1px"
              borderColor="border"
              rounded="sm"
              shadow="xs"
              px="2"
              py="3"
              maxW="full"
              overflowX="auto"
            >
              <Box w={`${preview.paperPx}px`} mx="auto">
                <Flex justify="center">
                  <Image
                    src={preview.image.src}
                    alt={t(`${k}logoAlt`)}
                    w={`${preview.widthPx}px`}
                    h={`${preview.heightPx}px`}
                    maxW="none"
                    css={{ imageRendering: "pixelated" }}
                  />
                </Flex>
                {firstHeader && (
                  <chakra.p mt="1" fontFamily="mono" fontSize="xs" fontWeight="bold" color="black" textAlign="center" truncate>
                    {firstHeader}
                  </chakra.p>
                )}
              </Box>
            </Box>
          ) : (
            <Flex align="center" gap="2" color="ink.muted" textStyle="sm">
              <ImageIcon size={16} aria-hidden="true" />
              {t(`${k}logoNone`)}
            </Flex>
          )}
          {preview && (
            <chakra.span textStyle="xs" color="ink.muted" data-testid="logo-size">
              {t(`${k}logoSize`, { w: preview.image.width, h: preview.image.height, mm: values.paper })}
            </chakra.span>
          )}
          <HStack gap="1">
            <Button size="sm" variant="outline" loading={busy} onClick={() => input.current?.click()}>
              {logo ? <RefreshCwIcon aria-hidden="true" /> : <UploadIcon aria-hidden="true" />}
              {logo ? t(`${k}logoChange`) : t(`${k}logoUpload`)}
            </Button>
            {logo && (
              <Menu.Root>
                <Menu.Trigger asChild>
                  <IconButton size="sm" variant="ghost" aria-label={t(`${k}logoMore`)}>
                    <icons.more />
                  </IconButton>
                </Menu.Trigger>
                <Portal>
                  <Menu.Positioner>
                    <Menu.Content>
                      <Menu.Item
                        value="delete"
                        color="red.fg"
                        onClick={() =>
                          void confirm({
                            title: t(`${k}logoAskDelete`),
                            description: t(`${k}logoAskDeleteText`),
                            destructive: true,
                            confirmLabel: t(`${k}logoDelete`),
                            onConfirm: () => set("logo", null),
                          })
                        }
                      >
                        <Trash2Icon aria-hidden="true" />
                        {t(`${k}logoDelete`)}
                      </Menu.Item>
                    </Menu.Content>
                  </Menu.Positioner>
                </Portal>
              </Menu.Root>
            )}
          </HStack>
        </Stack>
      </SettingsPage.Row>
      {logo && (
        <SettingsPage.Row label={t(`${k}logoOn`)} help={t(`${k}logoOnHelp`)} labelId="set-logo-on">
          <Toggle checked={values.logoOn} onChange={(v) => set("logoOn", v)} labelledBy="set-logo-on" />
        </SettingsPage.Row>
      )}
    </>
  );
}
