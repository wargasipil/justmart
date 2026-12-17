import { Badge, Box, Button, chakra, HStack, Stack, Table, Text } from "@chakra-ui/react";
import { FormAlert, FormDialog, formatMoney, icons, notify, useT } from "@wargasipil/san-ui-kit";
import { FileUpIcon } from "lucide-react";
import { useRef, useState, type ChangeEvent } from "react";
import { useTranslation } from "react-i18next";

import { ImportProductStatus } from "@gen/inventory_iface/v1/product_pb";

import { useImportProducts } from "../queries";
import { downloadTemplate, parseProductsCsv, type ParsedRow } from "./parse";

interface ImportResult {
  created: number;
  skipped: number;
  errored: number;
  errors: { sku: string; message: string }[];
}

// ImportDialog is the old frontend's CSV import (ImportProductsDialog) in the
// kit's FormDialog: choose a file, see each row checked (bad rows are skipped),
// import the good ones in one ImportProducts call (existing SKUs are skipped by
// the server), then the per-row outcome. With row errors the dialog stays open
// to show them; otherwise it closes with a toast.
export function ImportDialog({ open, onOpenChange, pharmacy }: { open: boolean; onOpenChange(open: boolean): void; pharmacy: boolean }) {
  const { t } = useTranslation();
  const { lang } = useT();
  const input = useRef<HTMLInputElement>(null);
  const importMut = useImportProducts();
  const [fileName, setFileName] = useState("");
  const [rows, setRows] = useState<ParsedRow[]>([]);
  const [problem, setProblem] = useState("");
  const [result, setResult] = useState<ImportResult | null>(null);
  const valid = rows.filter((r) => !r.error);

  const reset = () => {
    setFileName("");
    setRows([]);
    setProblem("");
    setResult(null);
    if (input.current) input.current.value = "";
  };

  const onFile = (e: ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    setFileName(file.name);
    setResult(null);
    void file.text().then((text) => {
      const parsed = parseProductsCsv(text, t, pharmacy);
      setRows(parsed.kind === "rows" ? parsed.rows : []);
      setProblem(
        parsed.kind === "missing"
          ? t("inventory.products.importMissingColumns", { cols: parsed.columns.join(", ") })
          : parsed.kind === "unreadable"
            ? t("inventory.products.importParseError")
            : "",
      );
    });
  };

  const submit = async () => {
    if (valid.length === 0) return false;
    const res = await importMut.mutateAsync({
      products: valid.map((r) => ({
        sku: r.sku,
        name: r.name,
        unit: r.unit,
        unitPrice: BigInt(r.unitPrice),
        prescriptionRequired: r.prescriptionRequired,
        units: r.units.map((u) => ({
          name: u.name,
          factor: BigInt(u.factor),
          sellPrice: BigInt(u.sellPrice),
          sellable: true,
          purchasable: true,
          active: true,
        })),
      })),
    });
    const summary = t("inventory.products.importSummary", { created: res.created, skipped: res.skipped, errored: res.errored });
    const errors = res.results.filter((x) => x.status === ImportProductStatus.ERROR).map((x) => ({ sku: x.sku, message: x.message }));
    if (errors.length === 0) {
      notify(summary, "success");
      reset();
      return undefined;
    }
    setRows([]);
    setResult({ created: res.created, skipped: res.skipped, errored: res.errored, errors });
    return false;
  };

  return (
    <FormDialog
      open={open}
      onOpenChange={(e) => {
        if (!e.open) reset();
        onOpenChange(e.open);
      }}
      title={t("inventory.products.importTitle")}
      size="lg"
      saveLabel={t("inventory.products.importRun", { count: valid.length })}
      onSubmit={submit}
    >
      <chakra.input ref={input} type="file" accept=".csv,text/csv" display="none" onChange={onFile} />
      <Stack gap="3">
        <HStack wrap="wrap" gap="2">
          <Button variant="outline" size="sm" onClick={() => input.current?.click()}>
            <FileUpIcon size={16} />
            {t("inventory.products.importChooseFile")}
          </Button>
          <Button variant="ghost" size="sm" onClick={downloadTemplate}>
            <icons.download />
            {t("inventory.products.importTemplate")}
          </Button>
          {fileName && (
            <Text textStyle="sm" color="ink.muted" truncate>
              {fileName}
            </Text>
          )}
        </HStack>
        <Text textStyle="xs" color="ink.muted">
          {t("inventory.products.importHelp")}
        </Text>
        {problem && <FormAlert status="error" title={problem} />}
        {result && (
          <FormAlert status="warning" title={t("inventory.products.importSummary", { created: result.created, skipped: result.skipped, errored: result.errored })}>
            <Stack gap="1" maxH="48" overflowY="auto">
              {result.errors.map((e, i) => (
                <Text key={i} textStyle="sm" fontFamily="mono">
                  {e.sku || "—"}: {e.message}
                </Text>
              ))}
            </Stack>
          </FormAlert>
        )}
        {rows.length > 0 && (
          <>
            <HStack gap="4" textStyle="sm">
              <Text>{t("inventory.products.importValidCount", { count: valid.length })}</Text>
              {rows.length > valid.length && (
                <Text color="red.fg">{t("inventory.products.importInvalidCount", { count: rows.length - valid.length })}</Text>
              )}
            </HStack>
            <Box maxH="80" overflowY="auto" borderWidth="1px" rounded="md">
              <Table.Root size="sm">
                <Table.Header>
                  <Table.Row>
                    <Table.ColumnHeader>#</Table.ColumnHeader>
                    <Table.ColumnHeader>{t("inventory.products.sku")}</Table.ColumnHeader>
                    <Table.ColumnHeader>{t("inventory.products.name")}</Table.ColumnHeader>
                    <Table.ColumnHeader>{t("inventory.products.unit")}</Table.ColumnHeader>
                    <Table.ColumnHeader textAlign="end">{t("v2.products.col.price")}</Table.ColumnHeader>
                    <Table.ColumnHeader>{t("inventory.products.importStatus")}</Table.ColumnHeader>
                  </Table.Row>
                </Table.Header>
                <Table.Body>
                  {rows.map((r) => (
                    <Table.Row key={r.row}>
                      <Table.Cell color="ink.muted">{r.row}</Table.Cell>
                      <Table.Cell fontFamily="mono">{r.sku || "—"}</Table.Cell>
                      <Table.Cell>{r.name || "—"}</Table.Cell>
                      <Table.Cell>{[r.unit, ...r.units.map((u) => `${u.name}×${u.factor}`)].filter(Boolean).join(" · ") || "—"}</Table.Cell>
                      <Table.Cell textAlign="end">{formatMoney(r.unitPrice, lang)}</Table.Cell>
                      <Table.Cell>
                        <Badge colorPalette={r.error ? "red" : "green"} title={r.error}>
                          {r.error ?? t("inventory.products.importRowValid")}
                        </Badge>
                      </Table.Cell>
                    </Table.Row>
                  ))}
                </Table.Body>
              </Table.Root>
            </Box>
          </>
        )}
      </Stack>
    </FormDialog>
  );
}
