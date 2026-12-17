import { chakra, HStack, Input, InputGroup, Progress } from "@chakra-ui/react";
import { notify } from "@wargasipil/san-ui-kit";
import { ScanLineIcon } from "lucide-react";
import { useState } from "react";
import { useTranslation } from "react-i18next";

import type { StocktakeLine } from "@gen/stocktake_iface/v1/stocktake_pb";

import { num, useLang } from "../format";
import { findLine, type Progress as CountProgressData } from "../model/count";
import { SCAN_ID } from "./CountInput";

// CountProgress: a bar, "806 / 1.284 dihitung" and, in red, the differences.
export function CountProgress({ p }: { p: CountProgressData }) {
  const { t } = useTranslation();
  const lang = useLang();
  return (
    <HStack gap="4" mb="4" wrap="wrap" data-testid="count-progress">
      <Progress.Root value={p.counted} max={Math.max(1, p.total)} size="sm" colorPalette="brand" flex="1" minW="40">
        <Progress.Track rounded="full">
          <Progress.Range />
        </Progress.Track>
      </Progress.Root>
      <chakra.span fontWeight="semibold">{t("v2.stock.st.progress", { counted: num(p.counted, lang), total: num(p.total, lang) })}</chakra.span>
      {p.diff > 0 && (
        <chakra.span color="red.fg" fontWeight="semibold">
          {t("v2.stock.st.diffs", { n: num(p.diff, lang) })}
        </chakra.span>
      )}
    </HStack>
  );
}

// ScanBox is where a scanner types: a batch number or a SKU and Enter finds
// its line (the scanner sends the Enter). An unknown code says so and, with
// onMissing (a manager), opens Tambah batch searching that code.
export function ScanBox({ lines, onFound, onMissing }: { lines: readonly StocktakeLine[]; onFound(l: StocktakeLine): void; onMissing?(code: string): void }) {
  const { t } = useTranslation();
  const [code, setCode] = useState("");
  return (
    <chakra.form
      onSubmit={(e) => {
        e.preventDefault();
        const found = findLine(lines, code);
        if (!found) {
          if (!code.trim()) return;
          if (onMissing) {
            onMissing(code.trim());
            setCode("");
          } else notify(t("v2.stock.cnt.notFound", { code: code.trim() }), "warning", t("v2.stock.cnt.notFoundHint"));
          return;
        }
        setCode("");
        onFound(found);
      }}
    >
      <InputGroup startElement={<ScanLineIcon />}>
        <Input
          id={SCAN_ID}
          size="xl"
          bg="bg"
          borderWidth="2px"
          borderColor="brand.solid"
          autoComplete="off"
          value={code}
          onChange={(e) => setCode(e.currentTarget.value)}
          placeholder={t("v2.stock.cnt.scan")}
          aria-label={t("v2.stock.cnt.scanShort")}
          data-testid="count-scan"
        />
      </InputGroup>
    </chakra.form>
  );
}
