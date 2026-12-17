import { chakra, createListCollection, Select } from "@chakra-ui/react";
import { useMemo } from "react";
import { useTranslation } from "react-i18next";

import type { MoneyAccount } from "../model";

import { K, money, useLang } from "../format";
import { typeOf } from "../ledger";
import { AccountIcon } from "./AccountIcon";

export interface AccountSelectProps {
  accounts: readonly MoneyAccount[];
  value: string | null;
  onChange(id: string): void;
  disabled?: boolean;
}

// AccountSelect chooses an account in the money dialogs (and the supplier's
// Pay dialog): each choice shows the type's icon, the name and its balance on
// the right. Inside a Field it takes the field's label and invalid state.
export function AccountSelect({ accounts, value, onChange, disabled }: AccountSelectProps) {
  const { t } = useTranslation();
  const lang = useLang();
  const collection = useMemo(
    () => createListCollection({ items: [...accounts], itemToString: (a) => a.name, itemToValue: (a) => a.id }),
    [accounts],
  );
  const chosen = accounts.find((a) => a.id === value);
  const line = (a: MoneyAccount) => (
    <chakra.span display="flex" alignItems="center" gap="2.5" w="full" minW="0">
      <AccountIcon type={typeOf(a.type)} size="sm" />
      <chakra.span fontWeight="medium" truncate flex="1" textAlign="start">
        {a.name}
      </chakra.span>
      <chakra.span textStyle="xs" color="ink.muted" whiteSpace="nowrap" fontVariantNumeric="tabular-nums">
        {t(`${K}form.balanceOf`, { amount: money(a.balance, lang) })}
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
          {accounts.map((a) => (
            <Select.Item key={a.id} item={a} py="2">
              {line(a)}
              <Select.ItemIndicator />
            </Select.Item>
          ))}
        </Select.Content>
      </Select.Positioner>
    </Select.Root>
  );
}
