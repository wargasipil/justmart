import { Box, Stack, Text } from "@chakra-ui/react";
import { notify } from "../../../core/lib/notify";
import { useTranslation } from "react-i18next";

import type { Product } from "@gen/inventory_iface/v1/product_pb";

import { serverFieldError } from "../../../core/lib/formErrors";
import { Choice } from "../../../core/routes/settings/parts/Controls";
import { MK } from "./model";
import { useKitchenSetup, useSetProductStation } from "./queries";

const FOLLOW = "__category__";

// StationPicker is the menu item's "Stasiun dapur" (card R8): a dish goes to
// its category's station unless it says otherwise here ("Satu menu bisa
// diatur lain di halaman menunya"). Managers change it; everyone sees it.
export function StationPicker({ product: p, canManage }: { product: Product; canManage: boolean }) {
  const { t } = useTranslation();
  const q = useKitchenSetup();
  const set = useSetProductStation();
  const stations = q.data?.stations ?? [];
  if (stations.length === 0) return null;
  const override = q.data?.overrides.find((o) => o.productId === p.id)?.stationId ?? "";
  const byCategory = stations.find((s) => s.categoryIds.includes(p.categoryId)) ?? stations[0];
  const items = [
    { value: FOLLOW, label: t(`${MK}followCategory`, { name: byCategory?.name ?? "—" }) },
    ...stations.map((s) => ({ value: s.id, label: s.name })),
  ];
  const change = async (v: string) => {
    try {
      await set.mutateAsync({ productId: p.id, stationId: v === FOLLOW ? "" : v });
      notify(t(`${MK}stationSaved`), "success");
    } catch (err) {
      notify.failed({ title: t(`${MK}failed`), description: serverFieldError(err).message, error: err });
    }
  };
  return (
    <Stack gap="2" data-testid="menu-station">
      <Box>
        <Text fontWeight="semibold" id="menu-station-label">
          {t(`${MK}stationTitle`)}
        </Text>
        <Text textStyle="sm" color="ink.muted">
          {t(`${MK}stationHint`)}
        </Text>
      </Box>
      {canManage ? (
        <Choice<string> value={override || FOLLOW} items={items} onChange={(v) => void change(v)} labelledBy="menu-station-label" />
      ) : (
        <Text textStyle="sm">{stations.find((s) => s.id === override)?.name ?? byCategory?.name}</Text>
      )}
    </Stack>
  );
}
