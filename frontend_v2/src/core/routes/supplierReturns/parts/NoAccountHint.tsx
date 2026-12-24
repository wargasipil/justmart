import { Link, Text } from "@chakra-ui/react";
import { useTranslation } from "react-i18next";
import { Link as RouterLink } from "react-router";

import { K } from "../words";

// NoAccountHint stands where the account picker would be when the shop has
// no active Kas & bank account (card RF1): Uang kembali and Cairkan saldo
// put the money INTO an account, so without one they can only fail. It says
// so and links to Kas & bank to add (or bring back) an account.
export function NoAccountHint() {
  const { t } = useTranslation();
  return (
    <Text textStyle="sm" color="fg.warning" data-testid="no-account-hint">
      {t(`${K}noAccount.text`)}{" "}
      <Link asChild color="brand.fg" fontWeight="medium">
        <RouterLink to="/cash-bank">{t(`${K}noAccount.link`)}</RouterLink>
      </Link>
    </Text>
  );
}
