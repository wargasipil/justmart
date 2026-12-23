import { Badge, Box, Button, Flex, HStack, IconButton, Menu, Portal, Stack, Switch, Text } from "@chakra-ui/react";
import { confirm, DetailPage, EmptyState, SanSkeleton } from "@wargasipil/san-ui-kit";
import { notify } from "../../../core/lib/notify";
import { ArrowDownIcon, ArrowUpIcon, CopyIcon, EllipsisIcon, ListChecksIcon, PencilIcon, PlusIcon } from "lucide-react";
import { useState } from "react";
import { useTranslation } from "react-i18next";

import type { MenuOption, MenuOptionGroup } from "@gen/inventory_iface/v1/modifier_pb";
import type { Product } from "@gen/inventory_iface/v1/product_pb";

import { QueryArea } from "../../../core/app/QueryArea";
import { serverFieldError } from "../../../core/lib/formErrors";
import { money, qtyText, useLangOf } from "../recipes/lang";
import { CopyOptionsDialog } from "./parts/CopyOptionsDialog";
import { GroupDialog, type GroupTarget } from "./parts/GroupDialog";
import { OptionDialog, type OptionTarget } from "./parts/OptionDialog";
import { useDeleteGroup, useDeleteOption, useMoveGroup, useOptions, useSetOptionSoldOut } from "./queries";

const K = "pack.restaurant.options.";

// OptionsPanel is the menu item's Pilihan tab (card R6, mockup resto_menu_1
// rail): the dish's option groups in the order the Kasir shows them, each
// with Wajib / pick one / up to N and its options (price added, default,
// own ingredients and their HPP). Every staff role marks an option Habis;
// managers add, change, order, remove and copy.
export function OptionsPanel({ product, canManage }: { product: Product; canManage: boolean }) {
  const { t } = useTranslation();
  const q = useOptions(product.id);
  const [groupTarget, setGroupTarget] = useState<GroupTarget | null>(null);
  const [optionTarget, setOptionTarget] = useState<OptionTarget | null>(null);
  const [copying, setCopying] = useState(false);
  const count = q.data?.groups.length;
  return (
    <DetailPage.Panel
      value="options"
      title={t(`${K}title`)}
      count={count !== undefined ? <span data-testid="options-count">{t(`${K}groups`, { count })}</span> : undefined}
      actions={
        canManage ? (
          <HStack gap="2">
            <Button size="sm" variant="ghost" onClick={() => setCopying(true)} data-testid="options-copy">
              <CopyIcon />
              {t(`${K}copy.open`)}
            </Button>
            <Button size="sm" variant="outline" onClick={() => setGroupTarget({ productId: product.id, group: null })} data-testid="options-add-group">
              <PlusIcon />
              {t(`${K}addGroup`)}
            </Button>
          </HStack>
        ) : undefined
      }
    >
      <QueryArea query={q} skeleton={<SanSkeleton shape="line" lines={6} />}>
        {(o) =>
          o.groups.length === 0 ? (
            <EmptyState.Root size="sm" data-testid="options-empty">
              <EmptyState.Indicator>
                <ListChecksIcon />
              </EmptyState.Indicator>
              <EmptyState.Title>{t(`${K}empty`)}</EmptyState.Title>
              <EmptyState.Description>{t(`${K}emptyHint`)}</EmptyState.Description>
            </EmptyState.Root>
          ) : (
            <Stack gap="4">
              {o.groups.map((g, i) => (
                <GroupCard
                  key={g.id}
                  group={g}
                  first={i === 0}
                  last={i === o.groups.length - 1}
                  canManage={canManage}
                  onEdit={() => setGroupTarget({ productId: product.id, group: g })}
                  onAddOption={() => setOptionTarget({ groupId: g.id, groupName: g.name, option: null })}
                  onEditOption={(op) => setOptionTarget({ groupId: g.id, groupName: g.name, option: op })}
                />
              ))}
              <Text textStyle="xs" color="ink.muted">
                {t(`${K}note`)}
              </Text>
            </Stack>
          )
        }
      </QueryArea>
      {canManage && (
        <>
          <GroupDialog target={groupTarget} onClose={() => setGroupTarget(null)} />
          <OptionDialog target={optionTarget} onClose={() => setOptionTarget(null)} />
          <CopyOptionsDialog to={product} open={copying} onClose={() => setCopying(false)} />
        </>
      )}
    </DetailPage.Panel>
  );
}

interface GroupCardProps {
  group: MenuOptionGroup;
  first: boolean;
  last: boolean;
  canManage: boolean;
  onEdit(): void;
  onAddOption(): void;
  onEditOption(o: MenuOption): void;
}

function GroupCard({ group: g, first, last, canManage, onEdit, onAddOption, onEditOption }: GroupCardProps) {
  const { t } = useTranslation();
  const move = useMoveGroup();
  const remove = useDeleteGroup();
  const ruleText = g.maxSelect > 1 ? t(`${K}pick.upTo`, { n: g.maxSelect }) : t(`${K}pick.one`);
  const drop = async () => {
    const ok = await confirm({
      title: t(`${K}removeGroupTitle`, { name: g.name }),
      description: t(`${K}removeGroupText`),
      confirmLabel: t(`${K}remove`),
      destructive: true,
      onConfirm: async () => {
        try {
          await remove.mutateAsync(g.id);
        } catch (err) {
          throw new Error(serverFieldError(err).message);
        }
      },
    });
    if (ok) notify(t(`${K}removed`, { name: g.name }), "success");
  };
  return (
    <Box borderWidth="1px" borderColor="border" rounded="lg" bg="surface" data-testid={`options-group-${g.name}`}>
      <Flex align="center" gap="2" px="4" py="3" borderBottomWidth="1px" borderColor="border" wrap="wrap">
        <Text fontWeight="semibold">{g.name}</Text>
        {g.required ? (
          <Badge colorPalette="red" variant="subtle" size="sm">
            {t(`${K}pick.required`)}
          </Badge>
        ) : (
          <Badge variant="subtle" size="sm">
            {t(`${K}optional`)}
          </Badge>
        )}
        <Text textStyle="xs" color="ink.muted">
          {ruleText}
        </Text>
        {canManage && (
          <HStack gap="0" ms="auto">
            <IconButton size="xs" variant="ghost" aria-label={t(`${K}editGroup`, { name: g.name })} onClick={onEdit}>
              <PencilIcon />
            </IconButton>
            <Menu.Root positioning={{ placement: "bottom-end" }}>
              <Menu.Trigger asChild>
                <IconButton size="xs" variant="ghost" aria-label={t(`${K}moreGroup`, { name: g.name })}>
                  <EllipsisIcon />
                </IconButton>
              </Menu.Trigger>
              <Portal>
                <Menu.Positioner>
                  <Menu.Content minW="44">
                    <Menu.Item value="up" disabled={first} onSelect={() => void move.mutateAsync({ id: g.id, up: true })}>
                      <ArrowUpIcon />
                      {t(`${K}moveUp`)}
                    </Menu.Item>
                    <Menu.Item value="down" disabled={last} onSelect={() => void move.mutateAsync({ id: g.id, up: false })}>
                      <ArrowDownIcon />
                      {t(`${K}moveDown`)}
                    </Menu.Item>
                    <Menu.Item value="remove" color="red.fg" onSelect={() => void drop()}>
                      {t(`${K}remove`)}
                    </Menu.Item>
                  </Menu.Content>
                </Menu.Positioner>
              </Portal>
            </Menu.Root>
          </HStack>
        )}
      </Flex>
      <Stack gap="0">
        {g.options.length === 0 && (
          <Text px="4" py="3" textStyle="sm" color="ink.muted">
            {t(`${K}noOptions`)}
          </Text>
        )}
        {g.options.map((o) => (
          <OptionRow key={o.id} option={o} canManage={canManage} onEdit={() => onEditOption(o)} />
        ))}
      </Stack>
      {canManage && (
        <Box px="4" py="2" borderTopWidth="1px" borderColor="border">
          <Button size="xs" variant="plain" color="brand.fg" px="0" onClick={onAddOption} data-testid={`options-add-option-${g.name}`}>
            <PlusIcon />
            {t(`${K}addOption`)}
          </Button>
        </Box>
      )}
    </Box>
  );
}

function OptionRow({ option: o, canManage, onEdit }: { option: MenuOption; canManage: boolean; onEdit(): void }) {
  const { t } = useTranslation();
  const lang = useLangOf();
  const soldOut = useSetOptionSoldOut();
  const remove = useDeleteOption();
  const toggle = async (next: boolean) => {
    try {
      await soldOut.mutateAsync({ id: o.id, soldOut: next });
      notify(next ? t(`${K}markedSoldOut`, { name: o.name }) : t(`${K}markedAvailable`, { name: o.name }), "success");
    } catch (err) {
      notify(serverFieldError(err).message, "error");
    }
  };
  const drop = async () => {
    const ok = await confirm({
      title: t(`${K}removeOptionTitle`, { name: o.name }),
      description: t(`${K}removeOptionText`),
      confirmLabel: t(`${K}remove`),
      destructive: true,
      onConfirm: async () => {
        try {
          await remove.mutateAsync(o.id);
        } catch (err) {
          throw new Error(serverFieldError(err).message);
        }
      },
    });
    if (ok) notify(t(`${K}removed`, { name: o.name }), "success");
  };
  const uses = o.ingredients.map((l) => `${l.componentName} ${qtyText(l.qtyBase, l.unit, lang)}`).join(", ");
  return (
    <Flex align="center" gap="3" px="4" py="2.5" borderTopWidth="1px" borderColor="border" _first={{ borderTopWidth: 0 }} data-testid={`options-option-${o.name}`}>
      <Box flex="1" minW="0">
        <HStack gap="2">
          <Text fontWeight="medium" textDecoration={o.soldOut ? "line-through" : undefined} color={o.soldOut ? "ink.muted" : undefined}>
            {o.name}
          </Text>
          {o.isDefault && (
            <Badge colorPalette="brand" variant="subtle" size="sm">
              {t(`${K}default`)}
            </Badge>
          )}
          {o.soldOut && (
            <Badge colorPalette="red" variant="subtle" size="sm">
              {t(`${K}soldOut`)}
            </Badge>
          )}
        </HStack>
        <Text textStyle="xs" color="ink.muted" truncate>
          {uses ? t(`${K}uses`, { uses, cost: o.costMissing ? "—" : money(o.cost, lang) }) : t(`${K}noUses`)}
        </Text>
      </Box>
      <Text fontWeight={o.priceDelta > 0n ? "semibold" : "normal"} color={o.priceDelta > 0n ? undefined : "ink.muted"} fontVariantNumeric="tabular-nums" minW="20" textAlign="end">
        {o.priceDelta > 0n ? `+${money(o.priceDelta, lang)}` : t(`${K}free`)}
      </Text>
      <Switch.Root
        size="sm"
        colorPalette="red"
        checked={o.soldOut}
        disabled={soldOut.isPending}
        onCheckedChange={({ checked }) => void toggle(checked)}
        aria-label={t(`${K}soldOutOf`, { name: o.name })}
        data-testid={`options-soldout-${o.name}`}
      >
        <Switch.HiddenInput />
        <Switch.Control>
          <Switch.Thumb />
        </Switch.Control>
        <Switch.Label textStyle="xs" color="ink.muted" hideBelow="sm">
          {t(`${K}soldOut`)}
        </Switch.Label>
      </Switch.Root>
      {canManage && (
        <HStack gap="0">
          <IconButton size="xs" variant="ghost" aria-label={t(`${K}editOption`, { name: o.name })} onClick={onEdit} data-testid={`options-edit-${o.name}`}>
            <PencilIcon />
          </IconButton>
          <Menu.Root positioning={{ placement: "bottom-end" }}>
            <Menu.Trigger asChild>
              <IconButton size="xs" variant="ghost" aria-label={t(`${K}moreOption`, { name: o.name })}>
                <EllipsisIcon />
              </IconButton>
            </Menu.Trigger>
            <Portal>
              <Menu.Positioner>
                <Menu.Content minW="40">
                  <Menu.Item value="remove" color="red.fg" onSelect={() => void drop()}>
                    {t(`${K}remove`)}
                  </Menu.Item>
                </Menu.Content>
              </Menu.Positioner>
            </Portal>
          </Menu.Root>
        </HStack>
      )}
    </Flex>
  );
}
