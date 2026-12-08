import { Badge, Box, HStack, Text, type TextProps } from "@chakra-ui/react";
import type { ReactNode } from "react";
import { useTranslation } from "react-i18next";

import { AccountTypeIcon } from "../../components/AccountSelect";
import type { AccountType } from "../../gen/finance_iface/v1/finance_pb";
import { accountTypeKey, balanceColor, formatSignedMoney, movementColor } from "../../lib/finance";
import { formatMoney } from "../../lib/format";

// Small display pieces the Keuangan pages share (list, detail, statement,
// report, the warehouse takings card). Page-local to routes/finance — not the
// shared components/ vocabulary — because nothing outside Keuangan renders a
// balance.

/** "🏦 Bank" — the type as a quiet badge with its glyph. */
export function AccountTypeBadge({ type }: { type: AccountType }) {
  const { t } = useTranslation();
  return (
    <Badge colorPalette="gray" variant="subtle" gap={1}>
      <AccountTypeIcon type={type} size={12} />
      {t(`finance.types.${accountTypeKey(type)}`)}
    </Badge>
  );
}

/** A balance: plain money, red below zero. */
export function BalanceText({ amount, ...rest }: { amount: bigint } & TextProps) {
  return (
    <Text as="span" fontFamily="mono" color={balanceColor(amount)} {...rest}>
      {formatMoney(amount)}
    </Text>
  );
}

/** A movement: "+Rp 10.000" in green, "−Rp 10.000" in red, zero muted. */
export function SignedAmount({ amount, ...rest }: { amount: bigint } & TextProps) {
  return (
    <Text as="span" fontFamily="mono" color={movementColor(amount)} {...rest}>
      {formatSignedMoney(amount)}
    </Text>
  );
}

/** One label-over-value cell of a detail grid. */
export function InfoField({ label, children }: { label: string; children: ReactNode }) {
  return (
    <Box minW={0}>
      <Text fontSize="xs" color="fg.muted" mb={1}>
        {label}
      </Text>
      <Box>{children}</Box>
    </Box>
  );
}

/** The archived marker beside an account's name. */
export function ArchivedBadge() {
  const { t } = useTranslation();
  return (
    <Badge size="sm" colorPalette="gray" flexShrink={0}>
      {t("common.archived")}
    </Badge>
  );
}

/** Name + archived marker, the way every Keuangan list prints an account. */
export function AccountName({ name, archived }: { name: string; archived?: boolean }) {
  return (
    <HStack gap={2} minW={0}>
      <Text fontWeight="medium" truncate>
        {name}
      </Text>
      {archived && <ArchivedBadge />}
    </HStack>
  );
}
