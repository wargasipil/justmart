import { Badge, Box, chakra, Field, Flex, HStack, IconButton, Input, InputGroup, RadioGroup, Stack, Text } from "@chakra-ui/react";
import { confirm, FormDialog, MoneyInput } from "@wargasipil/san-ui-kit";
import { notify } from "../../../core/lib/notify";
import { Trash2Icon } from "lucide-react";
import { useEffect, useState } from "react";
import { useTranslation } from "react-i18next";

import type { SalesChannel } from "@gen/pos_iface/v1/channel_pb";

import { serverFieldError } from "../../../core/lib/formErrors";
import { AccountSelect, OUTSIDE_ACCOUNT } from "../../../core/routes/cashBank/parts/AccountSelect";
import { useMoneyAccounts } from "../../../core/routes/cashBank/queries";
import { Toggle } from "../../../core/routes/settings/parts/Controls";
import { useLang } from "../../../core/routes/suppliers/format";
import { money } from "../../../core/routes/pos/words";
import { CK, type ChannelDraft, channelPrice, bpOf, draftOf, draftProblem, EMPTY_DRAFT, NEW_ACCOUNT, PRESETS, ROUND_TO } from "./model";
import { useCreateChannel, useDeleteChannel, useUpdateChannel } from "./queries";

const S = `${CK}setup.`;

// ChannelDialog adds or changes an ojol channel (Pengaturan > Saluran
// penjualan): its name (GoFood / GrabFood / ShopeeFood to start from, or the
// shop's own), the price on the platform (the Kasir price + a %, rounded),
// the platform's commission (% of the order + a fee per order), the account
// it pays into (an existing one or a new wallet "Dompet <name>") and whether
// the Kasir offers it.
export function ChannelDialog({ open, channel, taken, onClose }: { open: boolean; channel: SalesChannel | null; taken: readonly string[]; onClose(): void }) {
  const { t } = useTranslation();
  const lang = useLang();
  const accountsQ = useMoneyAccounts(false, open);
  const create = useCreateChannel();
  const update = useUpdateChannel();
  const remove = useDeleteChannel();
  const [d, setD] = useState<ChannelDraft>(EMPTY_DRAFT);
  const [err, setErr] = useState("");
  // The names already used, as one string: the effect re-seeds the form only
  // when the dialog opens, not on every render of the list behind it.
  const takenKey = taken.map((n) => n.toLowerCase()).join("|");
  useEffect(() => {
    if (!open) return;
    setErr("");
    if (channel) {
      setD(draftOf(channel, lang));
      return;
    }
    // A new channel starts from the first platform the shop does not have.
    const used = takenKey.split("|");
    const free = PRESETS.find((p) => !used.includes(p.name.toLowerCase()));
    setD(free ? { ...EMPTY_DRAFT, ...free } : EMPTY_DRAFT);
  }, [open, channel, takenKey, lang]);

  const save = async () => {
    const problem = draftProblem(d);
    if (problem) {
      setErr(t(`${S}problem.${problem}`));
      return false;
    }
    try {
      if (channel) await update.mutateAsync({ id: channel.id, draft: d });
      else await create.mutateAsync(d);
      notify(t(`${S}saved`, { name: d.name.trim() }), "success");
      return true;
    } catch (e) {
      setErr(serverFieldError(e).message);
      return false;
    }
  };
  const del = async () => {
    if (!channel) return;
    const ok = await confirm({ title: t(`${S}deleteTitle`, { name: channel.name }), description: t(`${S}deleteText`), confirmLabel: t("common.delete"), destructive: true });
    if (!ok) return;
    try {
      await remove.mutateAsync(channel.id);
      onClose();
    } catch (e) {
      notify.failed({ title: t(`${S}failed`), description: serverFieldError(e).message, error: e });
    }
  };
  const markup = bpOf(d.markupPct);
  const example = Number.isNaN(markup) ? null : channelPrice(32_000, markup, d.roundTo);
  const wallet = `Dompet ${d.name.trim() || "…"}`;

  return (
    <FormDialog
      open={open}
      onOpenChange={({ open: o }) => !o && onClose()}
      title={channel ? t(`${S}editTitle`, { name: channel.name }) : t(`${S}addTitle`)}
      saveLabel={t("common.save")}
      cancelLabel={t("common.cancel")}
      size="md"
      onSubmit={save}
      data-testid="channel-dialog"
    >
      <Stack gap="4">
        {!channel && (
          <Flex gap="2" wrap="wrap" role="group" aria-label={t(`${S}presets`)}>
            {PRESETS.map((p) => (
              <Badge
                key={p.name}
                as="button"
                // A preset fills the form; it must not submit it.
                {...{ type: "button" }}
                size="lg"
                variant={d.name === p.name ? "solid" : "outline"}
                colorPalette="brand"
                cursor="pointer"
                onClick={() => setD({ ...d, ...p })}
                data-testid={`channel-preset-${p.name}`}
              >
                {p.name}
              </Badge>
            ))}
          </Flex>
        )}
        <Field.Root>
          <Field.Label>{t(`${S}name`)}</Field.Label>
          <Input value={d.name} maxLength={30} placeholder={t(`${S}namePlaceholder`)} onChange={(e) => setD({ ...d, name: e.currentTarget.value })} data-testid="channel-name" />
        </Field.Root>
        <Box>
          <HStack gap="3" align="end" flexWrap="wrap">
            <Field.Root w="auto">
              <Field.Label>{t(`${S}markup`)}</Field.Label>
              <InputGroup endElement="%" w="28">
                <Input inputMode="decimal" value={d.markupPct} onChange={(e) => setD({ ...d, markupPct: e.currentTarget.value })} data-testid="channel-markup" />
              </InputGroup>
            </Field.Root>
            <Box>
              <Text textStyle="sm" fontWeight="medium" id="channel-round" mb="1.5">
                {t(`${S}roundTo`)}
              </Text>
              <RadioGroup.Root value={String(d.roundTo)} onValueChange={({ value }) => value && setD({ ...d, roundTo: Number(value) })} aria-labelledby="channel-round" size="sm">
                <Flex gap="2" wrap="wrap">
                  {ROUND_TO.map((r) => (
                    <RadioGroup.Item key={r} value={String(r)} borderWidth="1px" borderColor={d.roundTo === r ? "brand.solid" : "border"} rounded="md" px="2.5" py="1.5" data-testid={`channel-round-${r}`}>
                      <RadioGroup.ItemHiddenInput />
                      <RadioGroup.ItemIndicator />
                      <RadioGroup.ItemText>{money(r, lang)}</RadioGroup.ItemText>
                    </RadioGroup.Item>
                  ))}
                </Flex>
              </RadioGroup.Root>
            </Box>
          </HStack>
          <Text textStyle="xs" color="ink.muted" mt="1.5" data-testid="channel-example">
            {example === null ? t(`${S}problem.markup`) : t(`${S}example`, { from: money(32_000, lang), to: money(example, lang) })}
          </Text>
        </Box>
        <HStack gap="3" align="end" flexWrap="wrap">
          <Field.Root w="auto">
            <Field.Label>{t(`${S}commission`)}</Field.Label>
            <InputGroup endElement="%" w="28">
              <Input inputMode="decimal" value={d.commissionPct} onChange={(e) => setD({ ...d, commissionPct: e.currentTarget.value })} data-testid="channel-commission" />
            </InputGroup>
          </Field.Root>
          <Field.Root w="auto" flex="1" minW="10rem">
            <Field.Label>{t(`${S}fee`)}</Field.Label>
            <MoneyInput value={d.fee} onValueChange={({ value }) => setD({ ...d, fee: value })} data-testid="channel-fee" />
          </Field.Root>
        </HStack>
        <Field.Root>
          <Field.Label>{t(`${S}account`)}</Field.Label>
          <AccountSelect
            accounts={accountsQ.data ?? []}
            value={d.account === NEW_ACCOUNT ? OUTSIDE_ACCOUNT : d.account}
            onChange={(id) => setD({ ...d, account: id === OUTSIDE_ACCOUNT ? NEW_ACCOUNT : id })}
            outside={{ label: t(`${S}newWallet`), hint: wallet }}
          />
          <Field.HelperText>{t(`${S}accountHelp`)}</Field.HelperText>
        </Field.Root>
        <Flex align="center" justify="space-between" gap="3">
          <Box>
            <chakra.span textStyle="sm" fontWeight="medium" id="channel-enabled">
              {t(`${S}enabled`)}
            </chakra.span>
            <Text textStyle="xs" color="ink.muted">
              {t(`${S}enabledHelp`)}
            </Text>
          </Box>
          <Toggle checked={d.enabled} onChange={(enabled) => setD({ ...d, enabled })} labelledBy="channel-enabled" />
        </Flex>
        {err && (
          <Text textStyle="sm" color="fg.error" data-testid="channel-error">
            {err}
          </Text>
        )}
        {channel && (
          <Flex justify="flex-start">
            <IconButton size="sm" variant="ghost" color="fg.error" aria-label={t(`${S}delete`)} onClick={() => void del()} data-testid="channel-delete">
              <Trash2Icon />
            </IconButton>
          </Flex>
        )}
      </Stack>
    </FormDialog>
  );
}
