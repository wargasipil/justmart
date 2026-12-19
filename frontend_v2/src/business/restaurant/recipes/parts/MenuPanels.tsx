import { Box, Button, Checkbox, HStack, Input, Stack, Switch, Text } from "@chakra-ui/react";
import { DetailPage, EmptyState, notify } from "@wargasipil/san-ui-kit";
import { ClockIcon } from "lucide-react";
import { useState } from "react";
import { useTranslation } from "react-i18next";

import type { Product } from "@gen/inventory_iface/v1/product_pb";

import { serverFieldError } from "../../../../core/lib/formErrors";
import { FieldBox } from "../../../../core/routes/productDetail/parts/FieldBox";
import { MovementsList, UnitPriceList } from "../../../../core/routes/productDetail/parts/HistoryLists";
import { clockOk, DAY_KEYS, daysOf, maskOf } from "../lang";
import { useSetSellWindow, useSetSoldOut } from "../queries";
import { StationPicker } from "../../kitchen/StationPicker";

// UpcomingPanel: a tab whose content a later card builds (Pilihan: R6,
// Harga per saluran: R9) says so instead of showing an empty list.
export function UpcomingPanel({ value, text }: { value: string; text: string }) {
  return (
    <DetailPage.Panel value={value}>
      <EmptyState.Root size="sm" data-testid={`menu-upcoming-${value}`}>
        <EmptyState.Indicator>
          <ClockIcon />
        </EmptyState.Indicator>
        <EmptyState.Description>{text}</EmptyState.Description>
      </EmptyState.Root>
    </DetailPage.Panel>
  );
}

// AvailabilityPanel is the Ketersediaan tab: Habis now (every staff role,
// the till runs out), and the selling days and hours (managers). Outside
// the window the Kasir refuses the item.
export function AvailabilityPanel({ product: p, availableNow, canManage }: { product: Product; availableNow?: boolean; canManage: boolean }) {
  const { t } = useTranslation();
  const k = (s: string, o: Record<string, unknown> = {}) => t(`pack.restaurant.availability.${s}`, o);
  const soldOut = useSetSoldOut();
  const save = useSetSellWindow();
  const [days, setDays] = useState(() => daysOf(p.sellDays));
  const [from, setFrom] = useState(p.sellFrom);
  const [until, setUntil] = useState(p.sellUntil);
  const [error, setError] = useState<string>();
  const dirty = maskOf(days) !== p.sellDays || from !== p.sellFrom || until !== p.sellUntil;

  const toggle = async (next: boolean) => {
    try {
      await soldOut.mutateAsync({ productId: p.id, soldOut: next });
      notify(next ? t("pack.restaurant.menuItem.markedSoldOut", { name: p.name }) : t("pack.restaurant.menuItem.markedAvailable", { name: p.name }), "success");
    } catch (err) {
      notify(serverFieldError(err).message, "error");
    }
  };
  const submit = async () => {
    if (!days.some(Boolean)) return setError(k("noDay"));
    if (!clockOk(from) || !clockOk(until) || (from !== "" && from === until)) return setError(t("serverErrors.recipe.sellTimeInvalid"));
    setError(undefined);
    try {
      await save.mutateAsync({ productId: p.id, sellDays: maskOf(days), sellFrom: from, sellUntil: until });
      notify(k("saved"), "success");
    } catch (err) {
      setError(serverFieldError(err).message);
    }
  };

  return (
    <DetailPage.Panel value="availability">
      <Stack gap="6" maxW="xl">
        <HStack justify="space-between" align="start" gap="4">
          <Box>
            <Text fontWeight="semibold">{k("soldOut")}</Text>
            <Text textStyle="sm" color="ink.muted">
              {k("soldOutHint")}
            </Text>
          </Box>
          <Switch.Root
            colorPalette="red"
            checked={p.soldOut}
            disabled={soldOut.isPending}
            onCheckedChange={({ checked }) => void toggle(checked)}
            aria-label={k("soldOut")}
            data-testid="menu-soldout"
          >
            <Switch.HiddenInput />
            <Switch.Control>
              <Switch.Thumb />
            </Switch.Control>
          </Switch.Root>
        </HStack>
        <Text textStyle="sm" color={availableNow === false ? "warning.fg" : "ink.muted"} data-testid="menu-now">
          {availableNow === undefined ? "" : availableNow ? k("nowYes") : k("nowNo")}
        </Text>
        <Stack gap="4">
          <Box>
            <Text fontWeight="semibold">{k("window")}</Text>
            <Text textStyle="sm" color="ink.muted">
              {k("windowHint")}
            </Text>
          </Box>
          <FieldBox label={k("days")}>
            <HStack gap="3" flexWrap="wrap">
              {DAY_KEYS.map((d, i) => (
                <Checkbox.Root
                  key={d}
                  checked={days[i]}
                  disabled={!canManage}
                  colorPalette="brand"
                  onCheckedChange={({ checked }) => setDays((cur) => cur.map((on, j) => (j === i ? checked === true : on)))}
                >
                  <Checkbox.HiddenInput />
                  <Checkbox.Control />
                  <Checkbox.Label>{k(`day.${d}`)}</Checkbox.Label>
                </Checkbox.Root>
              ))}
            </HStack>
          </FieldBox>
          <HStack gap="4" align="start" flexWrap="wrap">
            <FieldBox label={k("from")} hint={k("fromHint")}>
              <Input type="time" value={from} disabled={!canManage} onChange={(e) => setFrom(e.currentTarget.value)} maxW="40" aria-label={k("from")} />
            </FieldBox>
            <FieldBox label={k("until")} hint={k("untilHint")}>
              <Input type="time" value={until} disabled={!canManage} onChange={(e) => setUntil(e.currentTarget.value)} maxW="40" aria-label={k("until")} />
            </FieldBox>
          </HStack>
          {error && (
            <Text color="red.fg" textStyle="sm" role="alert">
              {error}
            </Text>
          )}
          {canManage && (
            <HStack>
              <Button colorPalette="brand" size="sm" onClick={() => void submit()} disabled={!dirty} loading={save.isPending} data-testid="menu-window-save">
                {t("common.save")}
              </Button>
            </HStack>
          )}
        </Stack>
        {/* Card R8: where the dish is cooked (its category's station, or its own). */}
        <StationPicker product={p} canManage={canManage} />
      </Stack>
    </DetailPage.Panel>
  );
}

// HistoryPanel is the Riwayat tab: the selling price history, then the
// stock ledger of the item itself (a recipe item draws its ingredients, so
// its own ledger stays empty unless it is stocked).
export function HistoryPanel({ productId }: { productId: string }) {
  const { t } = useTranslation();
  return (
    <DetailPage.Panel value="history">
      <Stack gap="6">
        <Box>
          <Text fontWeight="semibold" mb="2">
            {t("pack.restaurant.menuItem.priceHistory")}
          </Text>
          <UnitPriceList productId={productId} />
        </Box>
        <Box>
          <Text fontWeight="semibold" mb="2">
            {t("inventory.movements.title")}
          </Text>
          <MovementsList productId={productId} />
        </Box>
      </Stack>
    </DetailPage.Panel>
  );
}
