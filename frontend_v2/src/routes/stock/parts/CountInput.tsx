import { chakra, Input } from "@chakra-ui/react";
import type { TFunction } from "i18next";

import type { StocktakeLine } from "@gen/stocktake_iface/v1/stocktake_pb";

import { diffOf } from "../model/count";

export const SCAN_ID = "count-scan";
export const inputId = (l: StocktakeLine) => `count-${l.id}`;

export interface CountEdit {
  // draft is the text typed and not saved yet (undefined = none).
  draft(lineId: string): string | undefined;
  onType(lineId: string, text: string): void;
  // onCommit saves the typed number (blur, Enter, the next scan).
  onCommit(lineId: string): void;
}

// CountInput is the number counted on the shelf for one line: digits only;
// it saves on leaving the field or Enter, and Enter goes back to the scan
// box for the next item (kit stock example CountInput).
export function CountInput({ line, edit, t, big = false }: { line: StocktakeLine; edit: CountEdit; t: TFunction; big?: boolean }) {
  const draft = edit.draft(line.id);
  const value = draft ?? (line.counted ? String(line.countedQty) : "");
  return (
    <Input
      id={inputId(line)}
      size={big ? "xl" : "sm"}
      w={big ? "full" : "24"}
      h={big ? "16" : undefined}
      textAlign="right"
      fontWeight="semibold"
      textStyle={big ? "2xl" : undefined}
      inputMode="numeric"
      autoComplete="off"
      placeholder="—"
      value={value}
      onChange={(e) => edit.onType(line.id, e.currentTarget.value.replace(/\D/g, ""))}
      onBlur={() => edit.onCommit(line.id)}
      onClick={(e) => e.stopPropagation()}
      onKeyDown={(e) => {
        if (e.key === "Enter") {
          e.preventDefault();
          edit.onCommit(line.id);
          document.getElementById(SCAN_ID)?.focus();
        }
      }}
      aria-label={t("v2.stock.cnt.countOf", { name: line.productName, batch: line.batchNumber })}
      data-testid={big ? "count-big-input" : `count-input-${line.batchNumber}`}
    />
  );
}

// DiffText is a line's difference: green "Cocok", red "-2" / "+3", nothing
// before it is counted.
export function DiffText({ line, t }: { line: StocktakeLine; t: TFunction }) {
  const d = diffOf(line);
  if (d === null) return null;
  return (
    <chakra.span color={d === 0 ? "green.fg" : "red.fg"} fontWeight="semibold" data-testid={`diff-${line.batchNumber}`}>
      {d === 0 ? t("v2.stock.cnt.match") : d > 0 ? `+${d}` : `${d}`}
    </chakra.span>
  );
}
