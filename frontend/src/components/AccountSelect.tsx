import { useMemo } from "react";
import { Flex, HStack, Stack, Text } from "@chakra-ui/react";
import { Banknote, Landmark, Smartphone, Wallet } from "lucide-react";
import { useTranslation } from "react-i18next";

import { AccountType, type FinancialAccount } from "../gen/finance_iface/v1/finance_pb";
import { accountTypeKey, balanceColor } from "../lib/finance";
import { formatMoney } from "../lib/format";
import { searchAccounts } from "../queries/finance";
import { useAccountRefs } from "../queries/refs";
import SearchableSelect from "./SearchableSelect";

/** The glyph for an account type — the same mark on every Keuangan surface. */
export function AccountTypeIcon({ type, size = 16 }: { type: AccountType; size?: number }) {
  switch (type) {
    case AccountType.CASH:
      return <Banknote size={size} />;
    case AccountType.BANK:
      return <Landmark size={size} />;
    case AccountType.EWALLET:
      return <Smartphone size={size} />;
    default:
      return <Wallet size={size} />;
  }
}

type Props = {
  value: string;
  /** Omit for a read-only display (pair with `disabled`). */
  onChange?: (id: string) => void;
  /** Fires with the full picked account alongside onChange. */
  onSelectItem?: (account: FinancialAccount | undefined) => void;
  /**
   * An account id never to offer — the source of a transfer, so the owner
   * cannot pick the same account on both sides (the server refuses that with
   * finance.same_account anyway).
   */
  excludeId?: string;
  /**
   * Trigger label override for a value whose account the caller already has.
   * Leave it off and the component resolves the label itself.
   */
  selectedLabel?: string;
  placeholder?: string;
  /** Accessible name when the picker stands alone (not inside a Field.Root). */
  ariaLabel?: string;
  disabled?: boolean;
  size?: "xs" | "sm" | "md" | "lg";
  width?: string | number;
};

// Keuangan account picker: the shared <SearchableSelect> in async mode (HARD
// RULE for dynamic option sources) pre-wired to SearchAccounts, which offers
// ACTIVE accounts only — an archived account takes no new money. Used by the
// transfer dialog, the restock payment dialog, the warehouse takings card and
// the report's account filter.
//
// It owns its trigger label: a pre-set value (a warehouse's saved cash account,
// a filter) resolves its name through ResolveAccounts on the single selected id,
// so no raw UUID flashes, and an archived account that is still SET somewhere
// still shows its name. The built-in clear (×) emits "" — that is how a
// warehouse's takings account is unset and how the payment dialog goes back to
// "paid outside the accounts".
export default function AccountSelect({
  value,
  onChange,
  onSelectItem,
  excludeId,
  selectedLabel,
  placeholder,
  ariaLabel,
  disabled,
  size,
  width,
}: Props) {
  const { t } = useTranslation();
  const refs = useAccountRefs(
    useMemo(() => (value && !selectedLabel ? [value] : []), [value, selectedLabel]),
  );
  const label = selectedLabel ?? refs.get(value)?.name;

  const load = useMemo(
    () =>
      excludeId
        ? async (q: string) => (await searchAccounts(q)).filter((a) => a.id !== excludeId)
        : searchAccounts,
    [excludeId],
  );

  return (
    <SearchableSelect
      value={value}
      onChange={onChange ?? (() => {})}
      onSelectItem={onSelectItem}
      loadOptions={load}
      itemToString={(a) => a.name}
      itemToValue={(a) => a.id}
      renderItem={(a) => <AccountOption account={a} />}
      selectedLabel={label}
      startElement={<Wallet size={14} />}
      placeholder={placeholder ?? t("finance.select.placeholder")}
      ariaLabel={ariaLabel}
      disabled={disabled}
      size={size}
      width={width}
    />
  );
}

// One dropdown row: the type glyph, the name over "provider · number", and the
// current balance on the right — the figure the owner checks before moving
// money out of it (red below zero, like everywhere else in Keuangan).
function AccountOption({ account }: { account: FinancialAccount }) {
  const { t } = useTranslation();
  const sub = [account.provider, account.accountNumber].filter(Boolean).join(" · ");
  return (
    <HStack gap={3} flex="1" minW={0}>
      <Flex
        align="center"
        justify="center"
        boxSize={8}
        flexShrink={0}
        borderRadius="md"
        bg="bg.muted"
        color="fg.muted"
      >
        <AccountTypeIcon type={account.type} />
      </Flex>
      <Stack gap={0} flex="1" minW={0}>
        <Text fontWeight="medium" truncate>
          {account.name}
        </Text>
        <Text fontSize="xs" color="fg.muted" truncate>
          {sub || t(`finance.types.${accountTypeKey(account.type)}`)}
        </Text>
      </Stack>
      <Text fontSize="sm" fontFamily="mono" flexShrink={0} color={balanceColor(account.balance)}>
        {formatMoney(account.balance)}
      </Text>
    </HStack>
  );
}
