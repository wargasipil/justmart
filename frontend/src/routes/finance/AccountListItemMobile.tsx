import { Box, Flex, HStack, Skeleton, SkeletonText, Stack, Text, chakra } from "@chakra-ui/react";
import { ChevronRight } from "lucide-react";
import { useTranslation } from "react-i18next";

import { AccountTypeIcon } from "../../components/AccountSelect";
import { AccountStatus, type FinancialAccount } from "../../gen/finance_iface/v1/finance_pb";
import { accountTypeKey } from "../../lib/finance";
import { AccountName, BalanceText } from "./financeBits";

// One account as a phone-width row: the table's seven columns don't fit at
// 390px, so the row keeps what identifies an account (type glyph, name, bank ·
// number) and the one figure it exists to show — the balance, red below zero.
// Tapping opens the detail page, which carries every action.
export default function AccountListItemMobile({
  account,
  onClick,
}: {
  account: FinancialAccount;
  onClick: () => void;
}) {
  const { t } = useTranslation();
  const archived = account.status === AccountStatus.ARCHIVED;
  const sub =
    [account.provider, account.accountNumber].filter(Boolean).join(" · ") ||
    t(`finance.types.${accountTypeKey(account.type)}`);
  return (
    <chakra.button
      type="button"
      onClick={onClick}
      w="full"
      textAlign="start"
      px={3}
      borderRadius="md"
      _hover={{ bg: "bg.muted" }}
      _focusVisible={{ outline: "2px solid", outlineColor: "colorPalette.focusRing" }}
    >
      <HStack gap={3} align="center" w="full" minW={0} py={2} opacity={archived ? 0.6 : 1}>
        <Flex
          align="center"
          justify="center"
          boxSize={10}
          flexShrink={0}
          borderRadius="md"
          bg="bg.muted"
          color="fg.muted"
        >
          <AccountTypeIcon type={account.type} size={18} />
        </Flex>
        <Stack gap={0.5} flex="1" minW={0}>
          <AccountName name={account.name} archived={archived} />
          <Text fontSize="xs" color="fg.muted" truncate>
            {sub}
          </Text>
        </Stack>
        <BalanceText amount={account.balance} fontSize="sm" flexShrink={0} />
        <Box color="fg.muted" flexShrink={0}>
          <ChevronRight size={16} />
        </Box>
      </HStack>
    </chakra.button>
  );
}

// Loading placeholder in the same shape, so rows swap in without a jump.
export function AccountListItemMobileSkeleton() {
  return (
    <HStack gap={3} align="center" w="full" minW={0} py={2} px={3}>
      <Skeleton boxSize="40px" borderRadius="md" flexShrink={0} />
      <Stack gap={1.5} flex="1" minW={0}>
        <SkeletonText noOfLines={1} w="60%" />
        <Skeleton h="3" w="40%" />
      </Stack>
      <Skeleton h="4" w="80px" flexShrink={0} />
    </HStack>
  );
}
