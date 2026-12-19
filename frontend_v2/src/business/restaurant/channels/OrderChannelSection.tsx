import { Flex, Stack, Text } from "@chakra-ui/react";
import { DetailPage } from "@wargasipil/san-ui-kit";
import { useTranslation } from "react-i18next";

import type { Sale } from "@gen/pos_iface/v1/sale_pb";

import { useLang } from "../../../core/routes/suppliers/format";
import { money } from "../../../core/routes/pos/words";
import { CK } from "./model";

const O = `${CK}order.`;

// OrderChannelSection: an ojol order's channel on the order page (card R9):
// the platform, its order number, the commission it kept and the account the
// money went to (and what it pays out net). Nothing for any other order.
export function OrderChannelSection({ sale }: { sale: Sale }) {
  const { t } = useTranslation();
  const lang = useLang();
  if (!sale.channelId) return null;
  const rows: [string, string, string][] = [
    [t(`${O}channel`), sale.channelName || "—", "order-channel-name"],
    ...(sale.channelRef ? [[t(`${O}ref`), sale.channelRef, "order-channel-ref"] as [string, string, string]] : []),
    [t(`${O}commission`), money(sale.channelCommission, lang), "order-channel-commission"],
    [t(`${O}net`), money(sale.total - sale.channelCommission, lang), "order-channel-net"],
  ];
  return (
    <DetailPage.Card title={t(`${O}title`)} data-testid="card-channel">
      <Stack gap="1.5">
        {rows.map(([label, value, id]) => (
          <Flex key={id} justify="space-between" gap="3" textStyle="sm">
            <Text color="ink.muted">{label}</Text>
            <Text fontWeight="semibold" fontVariantNumeric="tabular-nums" data-testid={id}>
              {value}
            </Text>
          </Flex>
        ))}
      </Stack>
    </DetailPage.Card>
  );
}
