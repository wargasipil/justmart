import { Button, chakra, IconButton, Stack } from "@chakra-ui/react";
import type { Column, Lang } from "@wargasipil/san-ui-kit";
import type { TFunction } from "i18next";
import { Trash2Icon } from "lucide-react";

import type { StocktakeLine } from "@gen/stocktake_iface/v1/stocktake_pb";

import { isNoExpiryDay } from "../../../lib/expiry";
import { isoText, num } from "../format";
import { diffOf } from "../model/count";
import { type CountEdit, CountInput, DiffText } from "./CountInput";
import { kindLabel } from "./Fields";

export type CntColumn = "product" | "system" | "counted" | "diff" | "action" | "remove";

export interface LineActions {
  disposition(l: StocktakeLine): void;
  remove(l: StocktakeLine): void;
}

// dispositionText is what happens to a line's difference at the finish.
export function dispositionText(l: StocktakeLine, t: TFunction): string {
  if (l.disposition !== "WRITE_OFF") return t("v2.stock.cnt.adjustment");
  return l.writeOffKind ? t("v2.stock.cnt.writeOff", { kind: kindLabel(t, l.writeOffKind) }) : t("v2.stock.cnt.writeOffNoKind");
}

// DispositionCell: a shortage's action as a button that opens its choice;
// a surplus is always an adjustment (plain text); nothing on a match.
function DispositionCell({ l, t, actions, readOnly }: { l: StocktakeLine; t: TFunction; actions: LineActions; readOnly: boolean }) {
  const d = diffOf(l);
  if (d === null || d === 0) return null;
  const text = dispositionText(l, t);
  if (d > 0 || readOnly) return <chakra.span textStyle="sm" color="ink.muted">{text}</chakra.span>;
  const problem = l.disposition === "WRITE_OFF" && !l.writeOffKind;
  return (
    <Button
      size="xs"
      variant="outline"
      colorPalette={problem ? "red" : l.disposition === "WRITE_OFF" ? "orange" : "gray"}
      onClick={(e) => {
        e.stopPropagation();
        actions.disposition(l);
      }}
      data-testid={`disposition-${l.batchNumber}`}
    >
      {text}
    </Button>
  );
}

// countColumns: the count sheet (kit stock example countColumns): the
// product with its batch and expiry under it, the system's number, the
// number counted (typed in the row), the difference live, the action of a
// difference and remove.
export function countColumns(o: {
  t: TFunction;
  lang: Lang;
  edit: CountEdit;
  actions: LineActions;
  readOnly: boolean;
}): Column<StocktakeLine, CntColumn>[] {
  const { t, lang, edit, actions, readOnly } = o;
  const c = (k: string) => t(`v2.stock.cnt.col.${k}`);
  const cols: Column<StocktakeLine, CntColumn>[] = [
    {
      key: "product",
      header: c("product"),
      sortable: false,
      cell: (l) => (
        <Stack as="span" gap="0">
          <chakra.span color="ink" fontWeight="medium">
            {l.productName}
          </chakra.span>
          <chakra.span textStyle="xs" color="ink.muted">
            <chakra.span fontFamily="mono">{l.batchNumber || "—"}</chakra.span> · {l.productSku} ·{" "}
            {isNoExpiryDay(l.expiryDate) ? t("v2.stock.bat.noExpiry") : t("v2.stock.cnt.expires", { date: isoText(l.expiryDate, lang) })}
          </chakra.span>
        </Stack>
      ),
      card: "title",
    },
    { key: "system", header: c("system"), sortable: false, numeric: true, cell: (l) => num(l.expectedQty, lang) },
    {
      key: "counted",
      header: c("counted"),
      sortable: false,
      cell: (l) => (readOnly ? (l.counted ? num(l.countedQty, lang) : "—") : <CountInput line={l} edit={edit} t={t} />),
      width: "8rem",
    },
    { key: "diff", header: c("diff"), sortable: false, numeric: true, cell: (l) => <DiffText line={l} t={t} />, card: "badge" },
    {
      key: "action",
      header: c("action"),
      sortable: false,
      cell: (l) => <DispositionCell l={l} t={t} actions={actions} readOnly={readOnly} />,
    },
  ];
  if (!readOnly) {
    cols.push({
      key: "remove",
      header: "",
      sortable: false,
      cell: (l) => (
        <IconButton
          size="sm"
          variant="ghost"
          color="ink.muted"
          aria-label={t("v2.stock.cnt.remove")}
          onClick={(e) => {
            e.stopPropagation();
            actions.remove(l);
          }}
        >
          <Trash2Icon />
        </IconButton>
      ),
      width: "3rem",
    });
  }
  return cols;
}
