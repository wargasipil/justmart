import { Badge, Box, Button, Flex, Grid, Stack, Text } from "@chakra-ui/react";
import { useQueryClient } from "@tanstack/react-query";
import { ArrowLeftIcon } from "lucide-react";
import { useEffect, useRef } from "react";
import { useTranslation } from "react-i18next";
import { useNavigate, useParams } from "react-router";

import { BillLines, BillTotals } from "../kasir/parts/Bill";
import { MenuGrid } from "../kasir/parts/MenuGrid";
import { MainButton } from "../kasir/parts/PayBlock";
import { PhoneKasir } from "../kasir/parts/Phone";
import { useKasir } from "../kasir/useKasir";
import { MT, useTable } from "./queries";
import { useBatalQty } from "../kitchen/useBatalQty";

// TableOrderPage adds dishes to a table's bill (Meja, card R7): the Kasir
// resto's menu grid and bill (its phone screens on a phone: Menu ->
// Pesanan), ending in "Kirim ke dapur", then back to the table. The Pelayan's
// order flow (mockup resto_meja_1: "reuses the phone Kasir screens") and the
// till's "Tambah menu". Nothing is paid here: a table pays at the Meja screen.
export default function TableOrderPage() {
  const { t } = useTranslation();
  const navigate = useNavigate();
  const { tableId = "", saleId = "" } = useParams();
  const qc = useQueryClient();
  // Back on the floor, the table shows what was just added and sent.
  const back = () => {
    void qc.invalidateQueries({ queryKey: ["tables"] });
    navigate(`/tables?t=${tableId}`);
  };
  const k = useKasir({ table: true, onSent: back });
  const tableQ = useTable(tableId);
  const opened = useRef("");
  const { cart } = k;
  useEffect(() => {
    if (!saleId || opened.current === saleId) return;
    opened.current = saleId;
    void cart.open(saleId).then((ok) => {
      if (!ok) back();
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [saleId, cart]);

  const sale = k.sale;
  const tableName = tableQ.data?.table?.name ?? sale?.tableName ?? "";
  const label = sale?.billLabel ?? "";
  const many = (tableQ.data?.bills.length ?? 1) > 1;
  const title = t(`${MT}tableTitle`, { name: tableName }) + (many && label ? ` · ${t(`${MT}bill`, { label })}` : "");
  const categoryName = (id: string) => k.chips.find((c) => c.value === id)?.label ?? "";
  const grid = {
    chips: k.chips,
    chip: k.chip,
    onChip: k.setChip,
    query: k.query,
    onQuery: k.setQuery,
    onEnter: k.onEnter,
    products: k.shown,
    stateOf: k.stateOf,
    counts: k.counts,
    colourOf: k.colourOf,
    categoryName,
    onAdd: (id: string) => void k.add(id),
    loading: k.loading,
  };
  // Card R8: lowering a dish the kitchen already has asks for BATAL first.
  const batal = useBatalQty(cart);
  const lines = <BillLines sale={sale} products={k.productById} onQty={batal.onQty} onEdit={k.options.edit} />;
  const head = (
    <Flex align="center" gap="2" data-testid="table-order-head">
      <Badge colorPalette="brand" variant="subtle" size="lg">
        {title}
      </Badge>
      {(sale?.guestCount ?? 0) > 0 && (
        <Text textStyle="sm" color="ink.muted">
          {t(`${MT}guests`, { n: sale!.guestCount })}
        </Text>
      )}
    </Flex>
  );

  return (
    <Box minH="100dvh" h={k.phone ? undefined : "100dvh"} overflow={k.phone ? undefined : "hidden"} bg="page" display="flex" flexDirection="column" data-testid="table-order" data-kasir="resto">
      {k.phone ? (
        <PhoneKasir k={k} grid={grid} head={head} lines={lines} waiting={null} warehouse={null} shift={null} onExit={back} table={title} />
      ) : (
        <>
          <Flex as="header" align="center" gap="3" px="4" h="14" bg="surface" borderBottomWidth="1px" borderColor="border" flexShrink={0}>
            <Button size="sm" variant="ghost" onClick={back} data-testid="table-order-back">
              <ArrowLeftIcon />
              {t(`${MT}backToTables`)}
            </Button>
            <Text as="h1" fontWeight="bold" textStyle="lg">
              {title}
            </Text>
          </Flex>
          <Grid templateColumns={{ md: "minmax(0, 1fr) 22rem", lg: "minmax(0, 1fr) 26rem" }} templateRows="minmax(0, 1fr)" flex="1" minH="0">
            <Box p="5" minH="0" overflowY="auto">
              <MenuGrid {...grid} inputRef={k.searchRef} />
            </Box>
            <Box bg="surface" borderStartWidth="1px" borderColor="border" minH="0" display="flex" flexDirection="column" overflow="hidden" data-testid="kasir-bill">
              <Stack gap="3" px="4" pt="3" pb="2" borderBottomWidth="1px" borderColor="border">
                {head}
              </Stack>
              <Box px="4" flex="1" minH="0" overflowY="auto">
                {lines}
              </Box>
              <Stack gap="2.5" px="4" pt="3" pb="3" borderTopWidth="1px" borderColor="border" bg="surface" data-testid="kasir-pay">
                <BillTotals sale={sale} items={k.items} />
                <MainButton k={k} />
              </Stack>
            </Box>
          </Grid>
        </>
      )}
      {k.options.dialog}
      {batal.dialog}
    </Box>
  );
}
