import { Box, Flex, HStack, IconButton, Stack, Text } from "@chakra-ui/react";
import { Button } from "@chakra-ui/react";
import { SettingsPage } from "@wargasipil/san-ui-kit";
import { notify } from "../../../core/lib/notify";
import { PencilIcon, PlusIcon } from "lucide-react";
import { useState } from "react";
import { useTranslation } from "react-i18next";

import type { SalesChannel } from "@gen/pos_iface/v1/channel_pb";

import { serverFieldError } from "../../../core/lib/formErrors";
import { Toggle } from "../../../core/routes/settings/parts/Controls";
import { useLang } from "../../../core/routes/suppliers/format";
import { money } from "../../../core/routes/pos/words";
import { ChannelDialog } from "./ChannelDialog";
import { CK, draftOf, pctOf } from "./model";
import { useChannels, useUpdateChannel } from "./queries";

const S = `${CK}setup.`;

// termsText: "Harga +19% dari harga kasir · komisi 20% + Rp 1.000".
export function useTermsText() {
  const { t } = useTranslation();
  const lang = useLang();
  return (c: Pick<SalesChannel, "markupBp" | "commissionBp" | "commissionFee">) => {
    const price = c.markupBp > 0 ? t(`${S}markupText`, { pct: pctOf(c.markupBp, lang) }) : t(`${S}samePrice`);
    const fee = c.commissionFee > 0n ? ` + ${money(c.commissionFee, lang)}` : "";
    return `${price} · ${t(`${S}commissionText`, { pct: pctOf(c.commissionBp, lang) })}${fee}`;
  };
}

// ChannelsSection is Pengaturan > Saluran penjualan (card R9, mockup
// resto_settings_1 phone): one card per ojol channel with its on/off switch
// (offered at the Kasir), its price rule and commission, and the account the
// platform pays into; "Tambah saluran". A menu item's own price on a channel
// is set on its "Harga per saluran" tab.
export function ChannelsSection() {
  const { t } = useTranslation();
  const lang = useLang();
  const q = useChannels();
  const update = useUpdateChannel();
  const terms = useTermsText();
  const channels = q.data ?? [];
  const [editing, setEditing] = useState<SalesChannel | null>(null);
  const [adding, setAdding] = useState(false);

  const toggle = async (c: SalesChannel, enabled: boolean) => {
    try {
      await update.mutateAsync({ id: c.id, draft: { ...draftOf(c, lang), enabled } });
      notify(t(enabled ? `${S}switchedOn` : `${S}switchedOff`, { name: c.name }), "success");
    } catch (err) {
      notify.failed({ title: t(`${S}failed`), description: serverFieldError(err).message, error: err });
    }
  };

  return (
    <>
      <SettingsPage.Card
        title={t(`${S}title`)}
        description={t(`${S}text`)}
        actions={
          <Button size="sm" variant="outline" onClick={() => setAdding(true)} data-testid="channel-add">
            <PlusIcon />
            {t(`${S}add`)}
          </Button>
        }
      >
        <Stack gap="3" data-testid="channels">
          {q.isSuccess && channels.length === 0 && (
            <Text textStyle="sm" color="ink.muted" data-testid="channels-empty">
              {t(`${S}empty`)}
            </Text>
          )}
          {channels.map((c) => (
            <Box key={c.id} borderWidth="1px" borderColor="border" rounded="lg" p="3" bg="surface" data-testid={`channel-${c.name}`}>
              <Flex align="center" gap="2">
                <Text fontWeight="bold" flex="1" id={`channel-name-${c.id}`}>
                  {c.name}
                </Text>
                <IconButton size="xs" variant="ghost" aria-label={t(`${S}edit`, { name: c.name })} onClick={() => setEditing(c)} data-testid={`channel-edit-${c.name}`}>
                  <PencilIcon />
                </IconButton>
                <Toggle checked={c.enabled} disabled={update.isPending} onChange={(v) => void toggle(c, v)} labelledBy={`channel-name-${c.id}`} />
              </Flex>
              <Text textStyle="xs" color="ink.muted" mt="1" data-testid={`channel-terms-${c.name}`}>
                {terms(c)}
              </Text>
              <HStack gap="1.5" textStyle="xs" mt="0.5">
                <Text color="ink.muted">{t(`${S}moneyTo`)}</Text>
                <Text fontWeight="semibold" data-testid={`channel-account-${c.name}`}>
                  {c.accountName || "—"}
                </Text>
              </HStack>
            </Box>
          ))}
          <Text textStyle="xs" color="ink.muted">
            {t(`${S}perMenuHint`)}
          </Text>
        </Stack>
      </SettingsPage.Card>
      <ChannelDialog open={adding || editing !== null} channel={editing} taken={channels.map((c) => c.name)} onClose={() => (setAdding(false), setEditing(null))} />
    </>
  );
}
