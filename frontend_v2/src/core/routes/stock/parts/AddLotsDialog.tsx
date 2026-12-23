import { Badge, Box, Checkbox, chakra, HStack, Stack, Text } from "@chakra-ui/react";
import { FormDialog, SearchInput } from "@wargasipil/san-ui-kit";
import { notify } from "../../../lib/notify";
import { keepPreviousData, useQuery } from "@tanstack/react-query";
import { useEffect, useState } from "react";
import { useTranslation } from "react-i18next";

import type { StocktakeLine, StocktakeSession } from "@gen/stocktake_iface/v1/stocktake_pb";

import { batchClient } from "../../../lib/clients";
import { errorCode } from "../../../lib/errors";
import { serverFieldError } from "../../../lib/formErrors";
import { warehouseCall } from "../../../lib/warehouse";
import { isoText, num, useLang } from "../format";
import { lotsToAdd } from "../model/count";
import { useAddLotsToCount } from "../mutations";
import { levelOf } from "./ExpiryBadge";

// AddLotsDialog is Tambah batch on a running opname (old AddBatchesDialog):
// search a product, SKU or batch number, tick the lots to count. Every lot of
// the product is offered, also the ones the system shows as EMPTY in this
// warehouse — the box found on the shelf that the ledger says is gone gets a
// line (system 0) and can be counted. Lots already on the sheet are shown but
// cannot be ticked again. A scan that finds no line opens this with the code.
export function AddLotsDialog({
  session,
  lines,
  open,
  initialQuery,
  onClose,
  onAdded,
}: {
  session: StocktakeSession;
  lines: readonly StocktakeLine[];
  open: boolean;
  initialQuery: string;
  onClose(): void;
  onAdded(batchIds: string[]): void;
}) {
  const { t } = useTranslation();
  const lang = useLang();
  const add = useAddLotsToCount(session.id, session.warehouseId);
  const [text, setText] = useState("");
  const [query, setQuery] = useState("");
  const [picked, setPicked] = useState<string[]>([]);
  const [error, setError] = useState("");

  useEffect(() => {
    if (!open) return;
    setText(initialQuery);
    setQuery(initialQuery.trim());
    setPicked([]);
    setError("");
  }, [open, initialQuery]);
  useEffect(() => {
    const h = setTimeout(() => setQuery(text.trim()), 250);
    return () => clearTimeout(h);
  }, [text]);

  const found = useQuery({
    queryKey: ["stock", "countLots", session.warehouseId, query],
    queryFn: async () =>
      (await batchClient.searchBatches({ query, warehouseId: session.warehouseId, onlyInStock: false, limit: 30 }, warehouseCall(session.warehouseId)))
        .batches,
    enabled: open && query !== "",
    placeholderData: keepPreviousData,
  });
  const lots = lotsToAdd(found.data ?? [], lines);
  const toggle = (id: string) => setPicked((p) => (p.includes(id) ? p.filter((x) => x !== id) : [...p, id]));

  return (
    <FormDialog
      open={open}
      onOpenChange={({ open: o }) => !o && onClose()}
      title={t("v2.stock.cnt.addTitle")}
      description={t("v2.stock.cnt.addDescription", { warehouse: session.warehouseName })}
      saveLabel={picked.length ? t("v2.stock.cnt.addSave", { count: picked.length }) : t("v2.stock.cnt.addSaveNone")}
      cancelLabel={t("common.cancel")}
      size="lg"
      onSubmit={async () => {
        if (picked.length === 0) {
          setError(t("v2.stock.cnt.addPickOne"));
          return false;
        }
        const res = await add.mutateAsync(picked);
        notify(t("v2.stock.cnt.added", { count: res.addedCount }), "success");
        onAdded(picked);
        onClose();
      }}
      onError={(e) => notify.failed({ title: t("v2.saveFailed"), description: serverFieldError(e).message, code: errorCode(e), error: e })}
      data-testid="add-lots-dialog"
    >
      <Stack gap="3">
        <SearchInput
          w="full"
          value={text}
          onValueChange={({ value }) => setText(value)}
          placeholder={t("v2.stock.cnt.addSearch")}
          aria-label={t("v2.stock.cnt.addSearch")}
          data-testid="add-lots-search"
        />
        {error && (
          <Text color="fg.error" textStyle="sm">
            {error}
          </Text>
        )}
        {query === "" ? (
          <Text textStyle="sm" color="ink.muted">
            {t("v2.stock.cnt.addHint")}
          </Text>
        ) : lots.length === 0 ? (
          <Text textStyle="sm" color="ink.muted">
            {found.isFetching ? t("common.loading") : t("v2.stock.cnt.addNone")}
          </Text>
        ) : (
          <Box as="ul" listStyleType="none" m="0" p="0" borderWidth="1px" borderColor="border" rounded="md" maxH="80" overflowY="auto">
            {lots.map(({ b, inSheet }) => (
              <chakra.li key={b.id} borderBottomWidth="1px" borderColor="border" _last={{ borderBottomWidth: 0 }}>
                <Checkbox.Root
                  w="full"
                  px="3"
                  py="2"
                  disabled={inSheet}
                  checked={inSheet || picked.includes(b.id)}
                  onCheckedChange={() => {
                    toggle(b.id);
                    setError("");
                  }}
                  data-testid={`add-lot-${b.batchNumber || b.id}`}
                >
                  <Checkbox.HiddenInput />
                  <Checkbox.Control />
                  <Checkbox.Label flex="1" minW="0">
                    <HStack justify="space-between" gap="3" w="full">
                      <Stack gap="0" minW="0">
                        <Text truncate>{b.productName}</Text>
                        <Text textStyle="xs" color="ink.muted">
                          <chakra.span fontFamily="mono">{b.batchNumber || "—"}</chakra.span> ·{" "}
                          {levelOf(b) === "none" ? t("v2.stock.bat.noExpiry") : isoText(b.expiryDate, lang)}
                        </Text>
                      </Stack>
                      {inSheet ? (
                        <Badge colorPalette="gray">{t("v2.stock.cnt.inSheet")}</Badge>
                      ) : Number(b.currentQuantity) > 0 ? (
                        <Text textStyle="sm" whiteSpace="nowrap">
                          {t("v2.stock.cnt.system", { n: num(b.currentQuantity, lang) })}
                        </Text>
                      ) : (
                        <Badge colorPalette="orange">{t("v2.stock.cnt.systemEmpty")}</Badge>
                      )}
                    </HStack>
                  </Checkbox.Label>
                </Checkbox.Root>
              </chakra.li>
            ))}
          </Box>
        )}
      </Stack>
    </FormDialog>
  );
}
