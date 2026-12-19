import { Badge, Box, Button, chakra, CloseButton, Dialog, Flex, Group, IconButton, Input, Portal, Stack, Text, useBreakpointValue } from "@chakra-ui/react";
import { SanSkeleton } from "@wargasipil/san-ui-kit";
import { CheckIcon, ChevronLeftIcon, MinusIcon, PlusIcon, UtensilsIcon } from "lucide-react";
import { useEffect, useState } from "react";
import { useTranslation } from "react-i18next";

import type { MenuOptionGroup } from "@gen/inventory_iface/v1/modifier_pb";

import type { PosOptionsDialogProps } from "../../../core/pack/types";
import { useCategoryRefs } from "../../../core/routes/productDetail/queries";
import { money, useLangOf } from "../recipes/lang";
import { canPick, chipsOf, hasChip, initialPicks, MAX_NOTE, missing, pickedIds, type Picks, ruleOf, tapChip, toggle, unitPrice } from "./model";
import { useNoteChips, useOptions } from "./queries";

const K = "pack.restaurant.options.pick.";

// OptionsDialog is the Kasir's "Pilihan menu" (card R6, mockup resto_mod_1):
// it opens when a dish with options is tapped, and from a line's "Ubah".
// Each group lists its options (required pick-one, optional up to a
// maximum; the price an option adds; a sold-out option struck through), then
// the kitchen note with quick chips, the quantity and the solid button with
// the live price. A centred window on a wide screen, the whole screen on a
// phone. The pack's slot in core's Kasir (Pack.posOptionsDialog).
export function OptionsDialog(p: PosOptionsDialogProps) {
  const phone = useBreakpointValue({ base: true, md: false }, { ssr: false }) ?? false;
  return (
    <Dialog.Root open={p.open} onOpenChange={({ open }) => !open && p.onClose()} placement="center" size={phone ? "full" : "md"} scrollBehavior="inside">
      <Portal>
        <Dialog.Backdrop />
        <Dialog.Positioner>
          <Dialog.Content data-testid="pos-options">{p.product && <Body key={`${p.product.id}-${p.line?.id ?? "new"}`} {...p} phone={phone} />}</Dialog.Content>
        </Dialog.Positioner>
      </Portal>
    </Dialog.Root>
  );
}

function Body({ product, unitPrice: base, line, onClose, onSubmit, phone }: PosOptionsDialogProps & { phone: boolean }) {
  const { t } = useTranslation();
  const lang = useLangOf();
  const id = product?.id ?? "";
  const q = useOptions(id);
  const chipsQ = useNoteChips(id);
  const cats = useCategoryRefs(product?.categoryId ? [product.categoryId] : []);
  const groups = q.data?.groups ?? [];
  const [picks, setPicks] = useState<Picks | null>(null);
  const [note, setNote] = useState(line?.note ?? "");
  const [qty, setQty] = useState(line?.qty ?? 1);
  const [tried, setTried] = useState(false);
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    if (q.data && picks === null) setPicks(initialPicks(q.data.groups, line?.options));
  }, [q.data, picks, line]);
  if (!product) return null;
  const cur = picks ?? {};
  const lacking = new Set(missing(groups, cur).map((g) => g.id));
  const each = unitPrice(base, groups, cur);
  const total = each * BigInt(Math.max(qty, 1));
  const examples = t(`${K}examples`, { returnObjects: true }) as unknown;
  const chips = chipsOf(chipsQ.data ?? [], Array.isArray(examples) ? (examples as string[]) : []);
  const category = cats.get(product.categoryId)?.name;

  const submit = async () => {
    setTried(true);
    if (!picks || lacking.size > 0) return;
    setBusy(true);
    try {
      if (await onSubmit({ optionIds: pickedIds(groups, picks), note: note.trim(), qty })) onClose();
    } finally {
      setBusy(false);
    }
  };
  const label = line ? t(`${K}save`, { price: money(total, lang) }) : phone ? t(`${K}addShort`, { price: money(total, lang) }) : t(`${K}add`, { price: money(total, lang) });

  return (
    <>
      <Dialog.Header>
        <Flex align="center" gap="3" minW="0" flex="1">
          {phone ? (
            <IconButton size="sm" variant="ghost" aria-label={t(`${K}back`)} onClick={onClose}>
              <ChevronLeftIcon />
            </IconButton>
          ) : (
            <Flex w="10" h="10" rounded="md" bg="orange.solid" color="white" align="center" justify="center" flexShrink={0}>
              <UtensilsIcon size={20} />
            </Flex>
          )}
          <Box minW="0">
            <Dialog.Title truncate>{product.name}</Dialog.Title>
            {!phone && (
              <Text textStyle="sm" color="ink.muted">
                {[money(base, lang), category].filter(Boolean).join(" · ")}
              </Text>
            )}
          </Box>
        </Flex>
      </Dialog.Header>
      {!phone && (
        <Dialog.CloseTrigger asChild>
          <CloseButton size="sm" />
        </Dialog.CloseTrigger>
      )}
      <Dialog.Body>
        <Stack gap="4">
          {phone && (
            <Box borderWidth="1px" borderColor="border" rounded="md" px="3" py="2" textStyle="sm">
              <chakra.span fontWeight="semibold">{money(base, lang)}</chakra.span>
              {category && <chakra.span color="ink.muted"> · {category}</chakra.span>}
            </Box>
          )}
          {q.isPending ? (
            <SanSkeleton shape="line" lines={4} />
          ) : (
            groups.map((g) => (
              <GroupPicker
                key={g.id}
                group={g}
                picks={cur}
                phone={phone}
                lacking={tried && lacking.has(g.id)}
                onTap={(optionId) => setPicks((p) => toggle(p ?? {}, g, optionId))}
              />
            ))
          )}
          <Box borderTopWidth={phone ? undefined : "1px"} borderColor="border" pt={phone ? undefined : "4"}>
            <Text textStyle={phone ? "xs" : "sm"} fontWeight="semibold" textTransform={phone ? "uppercase" : undefined} color={phone ? "ink.muted" : undefined} mb="2">
              {t(`${K}note`)}{" "}
              {!phone && (
                <chakra.span fontWeight="normal" color="ink.muted" textStyle="xs">
                  {t(`${K}optional`)}
                </chakra.span>
              )}
            </Text>
            <Input
              value={note}
              maxLength={MAX_NOTE}
              placeholder={t(`${K}notePlaceholder`)}
              onChange={(e) => setNote(e.currentTarget.value)}
              aria-label={t(`${K}note`)}
              data-testid="pos-options-note"
            />
            {chips.length > 0 && (
              <Flex gap="2" mt="2" wrap="wrap" role="group" aria-label={t(`${K}chips`)}>
                {chips.map((c) => {
                  const on = hasChip(note, c);
                  return (
                    <Button
                      key={c}
                      size="xs"
                      rounded="full"
                      variant={on ? "subtle" : "outline"}
                      colorPalette={on ? "brand" : "gray"}
                      aria-pressed={on}
                      onClick={() => setNote((n) => tapChip(n, c).slice(0, MAX_NOTE))}
                      data-testid={`pos-chip-${c}`}
                    >
                      {c}
                    </Button>
                  );
                })}
              </Flex>
            )}
          </Box>
        </Stack>
      </Dialog.Body>
      <Dialog.Footer borderTopWidth="1px" borderColor="border" gap="3">
        <Group attached>
          <IconButton size="md" variant="outline" aria-label={t(`${K}less`)} disabled={qty <= 1} onClick={() => setQty((n) => Math.max(1, n - 1))}>
            <MinusIcon />
          </IconButton>
          <Flex w="10" align="center" justify="center" borderYWidth="1px" borderColor="border" fontVariantNumeric="tabular-nums" data-testid="pos-options-qty">
            {qty}
          </Flex>
          <IconButton size="md" variant="outline" aria-label={t(`${K}more`)} onClick={() => setQty((n) => n + 1)}>
            <PlusIcon />
          </IconButton>
        </Group>
        <Button flex="1" colorPalette="brand" onClick={() => void submit()} loading={busy} disabled={!picks} data-testid="pos-options-submit">
          {label}
        </Button>
      </Dialog.Footer>
    </>
  );
}

// GroupPicker is one group: its name, Wajib, the rule (pick 1 / up to 3) and
// its options as toggle buttons with the price each adds.
function GroupPicker({ group: g, picks, phone, lacking, onTap }: { group: MenuOptionGroup; picks: Picks; phone: boolean; lacking: boolean; onTap(id: string): void }) {
  const { t } = useTranslation();
  const lang = useLangOf();
  const rule = ruleOf(g);
  const ruleText = rule.key === "one" ? t(`${K}one`) : t(`${K}upTo`, { n: rule.max });
  const cur = new Set(picks[g.id] ?? []);
  return (
    <Box role="group" aria-label={g.name} data-testid={`pos-group-${g.name}`}>
      {phone ? (
        <Text textStyle="xs" fontWeight="semibold" textTransform="uppercase" color={lacking ? "red.fg" : "ink.muted"} mb="2">
          {[g.name, rule.required ? t(`${K}required`) : "", ruleText].filter(Boolean).join(" · ")}
        </Text>
      ) : (
        <Flex align="center" gap="2" mb="2">
          <Text fontWeight="semibold" textStyle="sm">
            {g.name}
          </Text>
          {rule.required && (
            <Badge colorPalette="red" variant="subtle" size="sm">
              {t(`${K}required`)}
            </Badge>
          )}
          <Text textStyle="xs" color="ink.muted">
            {ruleText}
          </Text>
        </Flex>
      )}
      <Flex gap="2" wrap="wrap">
        {g.options.map((o) => {
          const on = cur.has(o.id);
          const enabled = canPick(picks, g, o.id);
          return (
            <Button
              key={o.id}
              size="sm"
              variant={on ? "subtle" : "outline"}
              colorPalette={on ? "brand" : "gray"}
              borderColor={on ? "brand.solid" : undefined}
              aria-pressed={on}
              disabled={!enabled}
              onClick={() => onTap(o.id)}
              data-testid={`pos-option-${o.name}`}
            >
              {on && g.maxSelect > 1 && <CheckIcon />}
              <chakra.span textDecoration={o.soldOut ? "line-through" : undefined}>{o.name}</chakra.span>
              {o.soldOut ? (
                <chakra.span textStyle="xs" color="ink.muted">
                  {t(`${K}soldOut`)}
                </chakra.span>
              ) : (
                o.priceDelta > 0n && (
                  <chakra.span textStyle="xs" color={on ? "brand.fg" : "ink.muted"}>
                    +{money(o.priceDelta, lang)}
                  </chakra.span>
                )
              )}
            </Button>
          );
        })}
      </Flex>
      {lacking && (
        <Text textStyle="xs" color="red.fg" mt="1" role="alert">
          {t(`${K}lacking`, { name: g.name })}
        </Text>
      )}
    </Box>
  );
}
