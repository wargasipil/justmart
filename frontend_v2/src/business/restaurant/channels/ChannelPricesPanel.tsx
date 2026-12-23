import { Box, Button, Flex, Input, InputGroup, Stack, Text } from "@chakra-ui/react";
import { DetailPage, EmptyState, FormDialog } from "@wargasipil/san-ui-kit";
import { notify } from "../../../core/lib/notify";
import { BikeIcon, PencilIcon } from "lucide-react";
import { useEffect, useState } from "react";
import { useTranslation } from "react-i18next";
import { useNavigate } from "react-router";

import type { ProductChannelPrice } from "@gen/pos_iface/v1/channel_pb";

import { serverFieldError } from "../../../core/lib/formErrors";
import { useLang } from "../../../core/routes/suppliers/format";
import { money } from "../../../core/routes/pos/words";
import { CK, netPerPortion, pctOf, type PriceDraft, priceDraftOf, pricesToSave } from "./model";
import { useProductChannelPrices, useSetProductChannelPrices } from "./queries";

const P = `${CK}prices.`;

// ChannelPricesPanel is a menu item's "Harga per saluran" tab (card R9,
// mockup resto_menu_1 phone): the Kasir price, then each ojol channel's price
// (the menu item's own, or the channel's markup) with its commission and the
// profit one portion leaves there after the commission and the HPP. Managers
// change the prices ("Ubah harga").
export function ChannelPricesPanel({ productId, hpp, canManage }: { productId: string; hpp: number | null; canManage: boolean }) {
  const { t } = useTranslation();
  const lang = useLang();
  const navigate = useNavigate();
  const q = useProductChannelPrices(productId);
  const [editing, setEditing] = useState(false);
  const rows = q.data?.prices ?? [];
  const first = rows.find((r) => r.enabled) ?? rows[0];
  const firstNet = first ? netPerPortion(first, hpp) : null;

  return (
    <DetailPage.Panel value="channels">
      {q.isSuccess && rows.length === 0 ? (
        <EmptyState.Root size="sm" data-testid="channel-prices-empty">
          <EmptyState.Indicator>
            <BikeIcon />
          </EmptyState.Indicator>
          <EmptyState.Title>{t(`${P}emptyTitle`)}</EmptyState.Title>
          <EmptyState.Description>{t(`${P}emptyText`)}</EmptyState.Description>
          {canManage && (
            <Button size="sm" variant="outline" onClick={() => navigate("/settings?section=channels")} data-testid="channel-prices-setup">
              {t(`${P}setup`)}
            </Button>
          )}
        </EmptyState.Root>
      ) : (
        <Stack gap="3" data-testid="channel-prices">
          <Box borderWidth="1px" borderColor="border" rounded="lg" bg="surface" px="4">
            <Row name={t(`${P}kasir`)} sub={t(`${P}basePrice`)} price={money(q.data?.kasirPrice ?? 0n, lang)} right={t(`${P}noCommission`)} testId="channel-price-kasir" />
            {rows.map((r) => (
              <PriceRow key={r.channelId} r={r} hpp={hpp} />
            ))}
          </Box>
          {first && firstNet !== null && (
            <Box borderWidth="1px" borderColor="border" rounded="md" bg="bg.subtle" px="3" py="2" textStyle="sm" data-testid="channel-net-note">
              {t(`${P}netNote`, { channel: first.channelName, amount: money(firstNet, lang) })}
            </Box>
          )}
          {canManage && rows.length > 0 && (
            <Flex justify="flex-end">
              <Button colorPalette="brand" onClick={() => setEditing(true)} data-testid="channel-prices-edit">
                <PencilIcon />
                {t(`${P}edit`)}
              </Button>
            </Flex>
          )}
        </Stack>
      )}
      {canManage && <ChannelPriceDialog open={editing} productId={productId} kasir={Number(q.data?.kasirPrice ?? 0n)} rows={rows} onClose={() => setEditing(false)} />}
    </DetailPage.Panel>
  );
}

function Row({ name, sub, price, right, testId, off }: { name: string; sub: string; price: string; right: string; testId: string; off?: boolean }) {
  return (
    <Flex justify="space-between" gap="3" py="3" borderBottomWidth="1px" borderColor="border" _last={{ borderBottomWidth: "0" }} opacity={off ? 0.6 : 1} data-testid={testId}>
      <Box minW="0">
        <Text fontWeight="semibold" textStyle="sm">
          {name}
        </Text>
        <Text textStyle="xs" color="ink.muted">
          {sub}
        </Text>
      </Box>
      <Box textAlign="end">
        <Text fontWeight="bold" textStyle="sm" fontVariantNumeric="tabular-nums">
          {price}
        </Text>
        <Text textStyle="xs" color="ink.muted">
          {right}
        </Text>
      </Box>
    </Flex>
  );
}

function PriceRow({ r, hpp }: { r: ProductChannelPrice; hpp: number | null }) {
  const { t } = useTranslation();
  const lang = useLang();
  const fee = r.commissionFee > 0n ? ` + ${money(r.commissionFee, lang)}` : "";
  const how = r.own ? t(`${P}own`) : r.markupBp > 0 ? `+${pctOf(r.markupBp, lang)}%` : t(`${P}same`);
  const net = netPerPortion(r, hpp);
  const sub = [how, r.enabled ? "" : t(`${P}off`), net !== null ? t(`${P}net`, { amount: money(net, lang) }) : ""].filter(Boolean).join(" · ");
  return <Row name={r.channelName} sub={sub} price={money(r.price, lang)} right={t(`${P}commission`, { pct: pctOf(r.commissionBp, lang) }) + fee} testId={`channel-price-${r.channelName}`} off={!r.enabled} />;
}

// ChannelPriceDialog is "Ubah harga": the menu item's own price per channel;
// an empty box follows the channel's markup (shown as the placeholder).
function ChannelPriceDialog({ open, productId, kasir, rows, onClose }: { open: boolean; productId: string; kasir: number; rows: readonly ProductChannelPrice[]; onClose(): void }) {
  const { t } = useTranslation();
  const lang = useLang();
  const save = useSetProductChannelPrices();
  const [d, setD] = useState<PriceDraft>({});
  const [err, setErr] = useState("");
  useEffect(() => {
    if (!open) return;
    setErr("");
    setD(priceDraftOf(rows));
  }, [open]); // re-seeded on open only
  const submit = async () => {
    const changes = pricesToSave(rows, d);
    if (changes.length === 0) return true;
    try {
      await save.mutateAsync({ productId, prices: changes });
      notify(t(`${P}saved`), "success");
      return true;
    } catch (e) {
      setErr(serverFieldError(e).message);
      return false;
    }
  };
  return (
    <FormDialog
      open={open}
      onOpenChange={({ open: o }) => !o && onClose()}
      title={t(`${P}editTitle`)}
      saveLabel={t("common.save")}
      cancelLabel={t("common.cancel")}
      size="sm"
      onSubmit={submit}
      data-testid="channel-price-dialog"
    >
      <Stack gap="3">
        <Text textStyle="sm" color="ink.muted">
          {t(`${P}editText`, { price: money(kasir, lang) })}
        </Text>
        {rows.map((r) => (
          <Flex key={r.channelId} align="center" gap="3">
            <Text flex="1" fontWeight="medium" textStyle="sm" id={`price-${r.channelId}`}>
              {r.channelName}
            </Text>
            <InputGroup startElement="Rp" w="44">
              <Input
                inputMode="numeric"
                value={d[r.channelId] ?? ""}
                placeholder={String(r.markupPrice)}
                aria-labelledby={`price-${r.channelId}`}
                onChange={(e) => setD({ ...d, [r.channelId]: e.currentTarget.value.replace(/\D/g, "") })}
                data-testid={`channel-price-input-${r.channelName}`}
              />
            </InputGroup>
          </Flex>
        ))}
        <Text textStyle="xs" color="ink.muted">
          {t(`${P}editHelp`)}
        </Text>
        {err && (
          <Text textStyle="sm" color="fg.error">
            {err}
          </Text>
        )}
      </Stack>
    </FormDialog>
  );
}
