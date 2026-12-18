import { chakra, createListCollection, Select } from "@chakra-ui/react";
import { WalletIcon } from "lucide-react";
import { useMemo } from "react";
import { useTranslation } from "react-i18next";

import { type MoneyAccount, OUTSIDE_ACCOUNT } from "../model";

import { K, money, useLang } from "../format";
import { typeOf } from "../ledger";
import { AccountIcon } from "./AccountIcon";

export { OUTSIDE_ACCOUNT };

export interface AccountSelectProps {
  accounts: readonly MoneyAccount[];
  value: string | null;
  onChange(id: string): void;
  disabled?: boolean;
  // outside adds a last choice "outside the accounts" (value OUTSIDE_ACCOUNT).
  outside?: { label: string; hint: string };
}

type Item = { kind: "account"; a: MoneyAccount } | { kind: "outside"; label: string; hint: string };
const valueOf = (i: Item) => (i.kind === "account" ? i.a.id : OUTSIDE_ACCOUNT);

// AccountSelect chooses an account in the money dialogs (and the supplier's
// Pay dialog): each choice shows the type's icon, the name and its balance on
// the right. Inside a Field it takes the field's label and invalid state.
// `outside` adds "Di luar akun" at the end (the Pay dialog, for the owner).
export function AccountSelect({ accounts, value, onChange, disabled, outside }: AccountSelectProps) {
  const { t } = useTranslation();
  const lang = useLang();
  const items = useMemo<Item[]>(
    () => [
      ...accounts.map((a): Item => ({ kind: "account", a })),
      ...(outside ? [{ kind: "outside", label: outside.label, hint: outside.hint } as Item] : []),
    ],
    [accounts, outside],
  );
  const collection = useMemo(
    () => createListCollection({ items, itemToString: (i) => (i.kind === "account" ? i.a.name : i.label), itemToValue: valueOf }),
    [items],
  );
  const chosen = items.find((i) => valueOf(i) === value);
  const line = (i: Item) =>
    i.kind === "account" ? (
      <chakra.span display="flex" alignItems="center" gap="2.5" w="full" minW="0">
        <AccountIcon type={typeOf(i.a.type)} size="sm" />
        <chakra.span fontWeight="medium" truncate flex="1" textAlign="start">
          {i.a.name}
        </chakra.span>
        <chakra.span textStyle="xs" color="ink.muted" whiteSpace="nowrap" fontVariantNumeric="tabular-nums">
          {t(`${K}form.balanceOf`, { amount: money(i.a.balance, lang) })}
        </chakra.span>
      </chakra.span>
    ) : (
      <chakra.span display="flex" alignItems="center" gap="2.5" w="full" minW="0" data-testid="account-outside">
        <chakra.span display="inline-flex" color="ink.muted" css={{ "& svg": { width: "4", height: "4" } }}>
          <WalletIcon />
        </chakra.span>
        <chakra.span fontWeight="medium" truncate flex="1" textAlign="start">
          {i.label}
        </chakra.span>
        <chakra.span textStyle="xs" color="ink.muted" truncate>
          {i.hint}
        </chakra.span>
      </chakra.span>
    );
  return (
    <Select.Root
      collection={collection}
      value={value ? [value] : []}
      onValueChange={(d) => d.value[0] && onChange(d.value[0])}
      positioning={{ sameWidth: true }}
      disabled={disabled}
    >
      <Select.HiddenSelect />
      <Select.Control>
        <Select.Trigger minH="11" pe="10">
          {chosen ? line(chosen) : <Select.ValueText placeholder={t(`${K}form.pick`)} />}
        </Select.Trigger>
        <Select.IndicatorGroup>
          <Select.Indicator />
        </Select.IndicatorGroup>
      </Select.Control>
      <Select.Positioner>
        <Select.Content>
          {items.map((i) => (
            <Select.Item key={valueOf(i)} item={i} py="2">
              {line(i)}
              <Select.ItemIndicator />
            </Select.Item>
          ))}
        </Select.Content>
      </Select.Positioner>
    </Select.Root>
  );
}
