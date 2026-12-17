import { chakra, Field, HStack, IconButton, Input } from "@chakra-ui/react";
import { icons } from "@wargasipil/san-ui-kit";
import { MinusIcon, PlusIcon } from "lucide-react";
import { useTranslation } from "react-i18next";

import { allocateFefo, heldBack, movable, todayIso } from "../fefo";
import { type FieldError, type LineDraft, readQty, stepQty } from "../form";
import { expiryText, num, useLang } from "../format";
import { useSourceLots } from "../queries";

export interface TransferLinesProps {
  lines: readonly LineDraft[];
  from: string | null;
  fromName: string;
  errors?: Record<string, FieldError>;
  // capped = the stepper stops at what the source can move (a direct move);
  // a request may ask for more.
  capped?: boolean;
  onQty(productId: string, qty: number | null): void;
  onRemove(productId: string): void;
}

const GRID = { base: "minmax(0, 1fr) 8.5rem 2rem", md: "minmax(0, 1fr) 9rem 2rem" };

// TransferLines lists the products to move (the kit example's TransferLines):
// the name with the source's stock under it, the quantity stepper (base units,
// up to what the source can move) with its answer under it, a remove button,
// and the batches FEFO will take for that quantity.
export function TransferLines({ lines, from, fromName, errors, capped = true, onQty, onRemove }: TransferLinesProps) {
  const { t } = useTranslation();
  if (lines.length === 0) return null;
  return (
    <chakra.div data-testid="transfer-lines">
      <chakra.div
        display="grid"
        gridTemplateColumns={GRID}
        gap="3"
        pb="1.5"
        borderBottomWidth="1px"
        borderColor="border"
        textStyle="xs"
        fontWeight="semibold"
        textTransform="uppercase"
        letterSpacing="wider"
        color="ink.muted"
        aria-hidden
      >
        <span>{t("v2.transfers.form.colProduct")}</span>
        <span>{t("v2.transfers.form.colQty")}</span>
      </chakra.div>
      {lines.map((l) => (
        <LineRow key={l.productId} l={l} from={from} fromName={fromName} error={errors?.[l.productId]} capped={capped} onQty={onQty} onRemove={onRemove} />
      ))}
    </chakra.div>
  );
}

interface LineRowProps {
  l: LineDraft;
  from: string | null;
  fromName: string;
  error?: FieldError;
  capped: boolean;
  onQty(productId: string, qty: number | null): void;
  onRemove(productId: string): void;
}

function LineRow({ l, from, fromName, error, capped, onQty, onRemove }: LineRowProps) {
  const { t } = useTranslation();
  const lang = useLang();
  const k = "v2.transfers.form.";
  const lots = useSourceLots(from, l.productId).data;
  const today = todayIso();
  const has = lots ? movable(lots, today) : undefined;
  const held = lots ? heldBack(lots, today) : 0;
  const picks = lots && l.qty ? allocateFefo(lots, l.qty, today).picks : [];
  const set = (q: number | null) => onQty(l.productId, q);
  const max = capped ? has : undefined;

  return (
    <chakra.div
      display="grid"
      gridTemplateColumns={GRID}
      gap="3"
      alignItems="start"
      py="2.5"
      borderBottomWidth="1px"
      borderColor="border.muted"
      data-testid={`line-${l.sku}`}
    >
      <chakra.div minW="0" pt="1.5">
        <chakra.div textStyle="sm" color="ink" fontWeight="medium" truncate>
          {l.name}
        </chakra.div>
        <chakra.div textStyle="xs" color="ink.muted">
          {has === undefined ? t(`${k}lotsLoading`) : t(`${k}hint`, { name: fromName, n: num(has, lang), unit: l.unit })}
        </chakra.div>
        {held > 0 && (
          <chakra.div textStyle="xs" color="orange.fg">
            {t(`${k}hintHeld`, { n: num(held, lang), unit: l.unit })}
          </chakra.div>
        )}
        {picks.map((p) => (
          <chakra.div key={p.lotId} textStyle="xs" color="ink.muted" fontFamily="mono" data-testid={`pick-${l.sku}`}>
            {t(`${k}pickLine`, {
              batch: p.batchNumber || "—",
              expiry: expiryText(p.expiry, lang, t("v2.transfers.doc.noExpiry")),
              n: num(p.qty, lang),
            })}
          </chakra.div>
        ))}
      </chakra.div>
      <Field.Root invalid={error !== undefined}>
        <HStack gap="1">
          <IconButton size="sm" variant="outline" aria-label={t(`${k}less`, { name: l.name })} onClick={() => set(stepQty(l.qty, -1, max))}>
            <MinusIcon />
          </IconButton>
          <Input
            size="sm"
            inputMode="numeric"
            value={l.qty === null ? "" : String(l.qty)}
            onChange={(e) => set(readQty(e.target.value))}
            aria-label={t(`${k}qtyOf`, { name: l.name })}
            textAlign="center"
            px="1"
            data-testid={`qty-${l.sku}`}
          />
          <IconButton size="sm" variant="outline" aria-label={t(`${k}more`, { name: l.name })} onClick={() => set(stepQty(l.qty, 1, max))}>
            <PlusIcon />
          </IconButton>
        </HStack>
        <Field.ErrorText>{error ? t(`v2.transfers.err.${error.key}`, { n: error.vars ? num(error.vars.n, lang) : "" }) : null}</Field.ErrorText>
      </Field.Root>
      <IconButton size="sm" variant="ghost" color="brand.fg" aria-label={t(`${k}remove`, { name: l.name })} onClick={() => onRemove(l.productId)}>
        <icons.close />
      </IconButton>
    </chakra.div>
  );
}
