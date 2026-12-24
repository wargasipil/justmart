import { Box, chakra, Grid, HStack, Portal, Stack, Table, Text } from "@chakra-ui/react";
import { useTranslation } from "react-i18next";

import type { PurchaseReturn } from "@gen/purchasing_iface/v1/return_pb";

import { useAppTitle } from "../../../queries/settings";
import { isoText, K, money, num, useLang } from "../words";
import { qtyText } from "./Lines";

// NotaRetur is the printable return note (A4 through the browser): the shop
// and the supplier, the lines with their batch, expiry, qty, reason and
// value, the total, the note, and two signature boxes: the shop's and the
// supplier's salesman (name + signature). It is mounted hidden and shown
// only to the printer (window.print()).
export function NotaRetur({ r, who }: { r: PurchaseReturn; who: string }) {
  const { t } = useTranslation();
  const lang = useLang();
  const shop = useAppTitle();
  const now = new Date();
  return (
    <Portal>
      <style>{`@media print { body > *:not([data-print-nota]) { display: none !important; } [data-print-nota] { display: block !important; } @page { size: A4; margin: 16mm; } }`}</style>
      <Box data-print-nota="" display="none" color="black" bg="white" fontSize="11pt" data-testid="nota-retur">
        <HStack justify="space-between" align="start" borderBottomWidth="2px" borderColor="black" pb="2" mb="3">
          <Box>
            <Text fontSize="16pt" fontWeight="bold">
              {t(`${K}nota.title`)}
            </Text>
            <Text>{shop}</Text>
          </Box>
          <Box textAlign="end">
            <Text fontWeight="bold">{r.returnNo}</Text>
            <Text>
              {t(`${K}nota.date`)}: {isoText(r.returnedAt, lang)}
            </Text>
          </Box>
        </HStack>
        <Grid templateColumns="1fr 1fr" gap="2" mb="3">
          <Text>
            {t(`${K}nota.supplier`)}: <b>{r.supplierName || "—"}</b>
          </Text>
          <Text>
            {t(`${K}nota.warehouse`)}: {r.warehouseName || "—"}
          </Text>
          <Text>
            {t(`${K}nota.from`)}: {who}
          </Text>
          {r.poNo && (
            <Text>
              {t(`${K}nota.po`)}: {r.poNo}
            </Text>
          )}
        </Grid>
        <Table.Root size="sm" variant="outline">
          <Table.Header>
            <Table.Row>
              <Table.ColumnHeader>{t(`${K}nota.item`)}</Table.ColumnHeader>
              <Table.ColumnHeader>{t(`${K}nota.batch`)}</Table.ColumnHeader>
              <Table.ColumnHeader>{t(`${K}nota.expiry`)}</Table.ColumnHeader>
              <Table.ColumnHeader textAlign="end">{t(`${K}nota.qty`)}</Table.ColumnHeader>
              <Table.ColumnHeader>{t(`${K}nota.reason`)}</Table.ColumnHeader>
              <Table.ColumnHeader textAlign="end">{t(`${K}nota.value`)}</Table.ColumnHeader>
            </Table.Row>
          </Table.Header>
          <Table.Body>
            {r.items.map((it) => (
              <Table.Row key={it.id}>
                <Table.Cell>{it.productName}</Table.Cell>
                <Table.Cell>{it.batchNumber || "—"}</Table.Cell>
                <Table.Cell>{isoText(it.expiryDate, lang)}</Table.Cell>
                <Table.Cell textAlign="end">{qtyText(it, (n) => num(n, lang))}</Table.Cell>
                <Table.Cell>
                  {it.reasonCode ? t(`${K}reason.${it.reasonCode}`) : it.reason}
                  {it.note ? ` (${it.note})` : ""}
                </Table.Cell>
                <Table.Cell textAlign="end">{money(it.valueAmount, lang)}</Table.Cell>
              </Table.Row>
            ))}
            <Table.Row>
              <Table.Cell colSpan={5} fontWeight="bold" textAlign="end">
                {t(`${K}nota.total`)}
              </Table.Cell>
              <Table.Cell textAlign="end" fontWeight="bold">
                {money(r.refundAmount, lang)}
              </Table.Cell>
            </Table.Row>
          </Table.Body>
        </Table.Root>
        {r.note && (
          <Text mt="3">
            {t(`${K}nota.note`)}: {r.note}
          </Text>
        )}
        <Grid templateColumns="1fr 1fr" gap="12" mt="12">
          {[t(`${K}nota.shop`), t(`${K}nota.salesman`)].map((label) => (
            <Stack key={label} gap="16">
              <Text>{label}</Text>
              <Box borderTopWidth="1px" borderColor="black" pt="1">
                <Text fontSize="9pt">{t(`${K}nota.nameSign`)}</Text>
              </Box>
            </Stack>
          ))}
        </Grid>
        <chakra.p mt="6" fontSize="8pt" color="gray.600">
          {t(`${K}nota.printedAt`, {
            when: now.toLocaleString(lang === "id" ? "id-ID" : "en-US"),
          })}
        </chakra.p>
      </Box>
    </Portal>
  );
}
