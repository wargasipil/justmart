import { Box, Button, Field, Flex, Grid, Kbd, SimpleGrid, Text } from "@chakra-ui/react";
import { formatMoney, MoneyInput } from "@wargasipil/san-ui-kit";
import { BanknoteIcon, ChefHatIcon, CreditCardIcon, QrCodeIcon, SendIcon } from "lucide-react";
import { useTranslation } from "react-i18next";

import { quickAmounts } from "../../../../core/routes/pos/model/cart";
import { useLang } from "../../../../core/routes/suppliers/format";
import { money } from "../../../../core/routes/pos/words";
import { METHODS, type Method } from "../model";
import { ChannelPaid } from "../../channels/ChannelPicker";
import type { Kasir } from "../useKasir";
import { KR } from "../useKasir";

const METHOD_ICON = { cash: BanknoteIcon, qris: QrCodeIcon, card: CreditCardIcon } as const;

// Methods: Tunai / QRIS / Kartu.
export function Methods({ value, onChange }: { value: Method; onChange(m: Method): void }) {
  const { t } = useTranslation();
  return (
    <Grid templateColumns="repeat(3, 1fr)" gap="2" role="radiogroup" aria-label={t(`${KR}method`)}>
      {METHODS.map((m) => {
        const Icon = METHOD_ICON[m];
        const on = m === value;
        return (
          <Button
            key={m}
            variant={on ? "subtle" : "outline"}
            colorPalette={on ? "brand" : "gray"}
            borderColor={on ? "brand.solid" : undefined}
            role="radio"
            aria-checked={on}
            onClick={() => onChange(m)}
            data-testid={`pay-${m}`}
          >
            <Icon />
            {t(`${KR}methods.${m}`)}
          </Button>
        );
      })}
    </Grid>
  );
}

// Cash: what the guest hands over ("Dibayar"), Uang pas + round amounts,
// and the change in green.
export function Cash({ k, columns = 4 }: { k: Kasir; columns?: number }) {
  const { t } = useTranslation();
  const lang = useLang();
  return (
    <>
      <Field.Root>
        <Flex align="center" borderWidth="1px" borderColor="border" rounded="md" ps="3" bg="surface" w="full">
          <Text color="ink.muted" textStyle="sm" whiteSpace="nowrap">
            {t(`${KR}received`)}
          </Text>
          <MoneyInput
            value={k.received}
            onValueChange={({ value }) => k.setReceived(value)}
            border="none"
            fontWeight="semibold"
            aria-label={t(`${KR}received`)}
            data-testid="pos-paid"
          />
        </Flex>
      </Field.Root>
      <SimpleGrid columns={columns} gap="2">
        {[k.total, ...quickAmounts(k.total)].map((v, i) => (
          <Button key={`${i}-${v}`} size="sm" variant="outline" disabled={k.total === 0} onClick={() => k.setReceived(v)} data-testid={`quick-${i}`}>
            {i === 0 ? t("v2.pos.exact") : formatMoney(v, lang, { currency: "" })}
          </Button>
        ))}
      </SimpleGrid>
      <Flex justify="space-between" fontWeight="semibold">
        <Text>{t("v2.pos.changeDue")}</Text>
        <Text color={k.change !== null ? "green.fg" : "ink.muted"} fontVariantNumeric="tabular-nums" data-testid="pos-change">
          {k.change !== null ? money(k.change, lang) : "—"}
        </Text>
      </Flex>
    </>
  );
}

// mainLabel: the one solid button. Bayar dulu: "Bayar & kirim ke dapur";
// Bayar nanti: "Kirim ke dapur" for a new order, "Bayar" (or "Bayar & kirim
// tambahan" when dishes were added) for one opened from Belum bayar.
// An ojol order paid by its platform (card R9) is finished, not paid:
// "Selesai & kirim ke dapur".
export function mainLabel(k: Pick<Kasir, "sendsFirst" | "sent" | "unfired"> & { viaChannel?: boolean }): string {
  if (k.sendsFirst) return "sendKitchen";
  if (k.viaChannel) return !k.sent || k.unfired ? "channelDoneAndSend" : "channelDone";
  if (!k.sent) return "payAndSend";
  return k.unfired ? "payAndSendMore" : "pay";
}

export function MainButton({ k, keyHint = true, w = "full" }: { k: Kasir; keyHint?: boolean; w?: string }) {
  const { t } = useTranslation();
  const label = mainLabel(k);
  return (
    <Button
      size="lg"
      colorPalette="brand"
      w={w}
      loading={k.busy}
      disabled={k.items === 0}
      onClick={k.finish}
      data-testid={label === "sendKitchen" ? "pos-send" : "pos-finish"}
      data-action={label}
    >
      {label === "sendKitchen" ? <SendIcon /> : <ChefHatIcon />}
      {t(`${KR}${label}`)}
      {keyHint && (
        <Kbd size="sm" variant="subtle" ms="1">
          F8
        </Kbd>
      )}
    </Button>
  );
}

// SplitLink: Bagi bayar (tunai + QRIS), restaurant only.
export function SplitLink({ k }: { k: Kasir }) {
  const { t } = useTranslation();
  if (!k.split || k.sendsFirst) return null;
  return (
    <Box textAlign="center">
      <Button size="xs" variant="plain" color="brand.fg" onClick={k.split} disabled={k.items === 0} data-testid="pos-split-open">
        {t(`${KR}split`)}
      </Button>
    </Box>
  );
}

// PayBlock: the bottom of the bill on desktop, pinned so it is always in
// view at 1280x720: how it is paid and the main button.
export function PayBlock({ k }: { k: Kasir }) {
  return (
    <>
      {!k.sendsFirst &&
        (k.viaChannel ? (
          <ChannelPaid channel={k.channelName} account={k.channelAccount} />
        ) : (
          <>
            <Methods value={k.method} onChange={k.setMethod} />
            {k.method === "cash" && <Cash k={k} />}
          </>
        ))}
      <MainButton k={k} />
      <SplitLink k={k} />
    </>
  );
}
