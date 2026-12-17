import { chakra, Flex } from "@chakra-ui/react";
import { useTranslation } from "react-i18next";

import { K, money, useLang } from "../format";
import { accountTypes } from "../ledger";
import type { Totals } from "../model";

// TotalsBar sits above the accounts: all the shop's money in big figures,
// then the sum of each type (cash, bank, digital wallets), from
// GetAccountsSummary (active accounts only).
export function TotalsBar({ summary }: { summary: Totals }) {
  const { t } = useTranslation();
  const lang = useLang();
  return (
    <Flex
      as="section"
      aria-label={t(`${K}totals`)}
      wrap="wrap"
      align="flex-end"
      columnGap={{ base: "6", md: "10" }}
      rowGap="3"
      px={{ base: "4", md: "5" }}
      py="4"
      mb="5"
      bg="surface"
      borderWidth="1px"
      borderColor="border"
      rounded="lg"
      fontVariantNumeric="tabular-nums"
    >
      <chakra.div flexBasis={{ base: "100%", md: "auto" }}>
        <chakra.div textStyle="xs" color="ink.muted">
          {t(`${K}total`)}
        </chakra.div>
        <chakra.div textStyle={{ base: "2xl", md: "3xl" }} fontWeight="bold" color="ink" lineHeight="1.2">
          {money(summary.total, lang)}
        </chakra.div>
      </chakra.div>
      {accountTypes.map((type) => (
        <chakra.div key={type}>
          <chakra.div textStyle="xs" color="ink.muted">
            {t(`${K}type.${type}`)}
          </chakra.div>
          <chakra.div textStyle={{ base: "sm", md: "md" }} fontWeight="semibold" color="ink">
            {money(summary[type], lang)}
          </chakra.div>
        </chakra.div>
      ))}
    </Flex>
  );
}
