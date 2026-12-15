import { Box, chakra, HStack, Stack } from "@chakra-ui/react";
import { EmptyState } from "@wargasipil/san-ui-kit";
import { ScanLineIcon } from "lucide-react";
import { useTranslation } from "react-i18next";

import type { StocktakeLine } from "@gen/stocktake_iface/v1/stocktake_pb";

import { num, useLang } from "../format";
import { diffOf } from "../model/count";
import { type CountEdit, CountInput, DiffText, inputId } from "./CountInput";

const signed = (n: number) => (n > 0 ? `+${n}` : `${n}`);

// PhoneCount is the count sheet on a phone, made for walking the shelves
// (kit stock example PhoneCount): the scanned item opens big (System beside
// a large Dihitung field, the difference under it); the next scan saves it
// and opens the next; the ones counted in this visit are listed below.
export function PhoneCount({ current, recent, edit }: { current?: StocktakeLine; recent: readonly StocktakeLine[]; edit: CountEdit }) {
  const { t } = useTranslation();
  const lang = useLang();
  return (
    <Stack gap="4">
      {current ? (
        <Box bg="bg" borderWidth="2px" borderColor="brand.solid" rounded="xl" p="4" data-testid="count-current">
          <chakra.div fontWeight="semibold" textStyle="md">
            {current.productName}
          </chakra.div>
          <chakra.div textStyle="xs" color="ink.muted" mb="3">
            <chakra.span fontFamily="mono">{current.batchNumber}</chakra.span> · {current.productSku}
          </chakra.div>
          <HStack align="flex-end" gap="4">
            <Stack gap="0" flex="1">
              <chakra.span textStyle="xs" color="ink.muted">
                {t("v2.stock.cnt.col.system")}
              </chakra.span>
              <chakra.span textStyle="2xl" fontWeight="bold" color="ink.muted">
                {num(current.expectedQty, lang)}
              </chakra.span>
              {diffOf(current) !== null && (
                <chakra.span textStyle="xs">
                  {t("v2.stock.cnt.col.diff")} <DiffText line={current} t={t} />
                </chakra.span>
              )}
            </Stack>
            <Stack gap="1" flex="1.4">
              <chakra.label htmlFor={inputId(current)} textStyle="xs" color="ink.muted">
                {t("v2.stock.cnt.col.counted")}
              </chakra.label>
              <CountInput key={current.id} line={current} edit={edit} t={t} big />
            </Stack>
          </HStack>
        </Box>
      ) : (
        <EmptyState.Root size="sm">
          <EmptyState.Indicator>
            <ScanLineIcon />
          </EmptyState.Indicator>
          <EmptyState.Title>{t("v2.stock.cnt.scanFirst")}</EmptyState.Title>
          <EmptyState.Description>{t("v2.stock.cnt.scanFirstHint")}</EmptyState.Description>
        </EmptyState.Root>
      )}
      {recent.length > 0 && (
        <Stack gap="2" data-testid="count-recent">
          <chakra.div textStyle="xs" fontWeight="semibold" color="ink.muted" textTransform="uppercase" letterSpacing="wide">
            {t("v2.stock.cnt.recent")}
          </chakra.div>
          {recent.map((l) => (
            <HStack key={l.id} justify="space-between" bg="bg" borderWidth="1px" rounded="lg" px="3" py="2.5" gap="3">
              <chakra.span textStyle="sm" fontWeight="medium" truncate>
                {l.productName} · {l.batchNumber}
              </chakra.span>
              <chakra.span textStyle="sm" flexShrink="0">
                {diffOf(l) === 0 ? (
                  <DiffText line={l} t={t} />
                ) : (
                  <chakra.span color="red.fg" fontWeight="semibold">
                    {num(l.countedQty, lang)} ({signed(diffOf(l) ?? 0)})
                  </chakra.span>
                )}
              </chakra.span>
            </HStack>
          ))}
        </Stack>
      )}
    </Stack>
  );
}
