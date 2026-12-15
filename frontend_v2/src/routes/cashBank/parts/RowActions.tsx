import { Button, chakra } from "@chakra-ui/react";
import { ArrowLeftRightIcon } from "lucide-react";
import { useTranslation } from "react-i18next";

import type { MoneyAccount } from "../model";

import { K } from "../format";
import { type AccountActions, AccountMenu } from "./AccountMenu";

// RowActions ends an account's row: the fast button Move (the frequent step
// for an account, kit guidelines "Actions", rule 3) and the "...". An
// archived account has only the "...", and so has Admin (no Move).
export function RowActions({ account, actions, canWrite = true }: { account: MoneyAccount; actions: AccountActions; canWrite?: boolean }) {
  const { t } = useTranslation();
  return (
    <chakra.span display="flex" alignItems="center" justifyContent="flex-end" gap="1">
      {canWrite && account.active && (
        <Button
          size="xs"
          variant="outline"
          aria-label={t(`${K}moveFrom`, { name: account.name })}
          onClick={(e) => {
            e.stopPropagation();
            actions.move(account);
          }}
        >
          <ArrowLeftRightIcon />
          {t(`${K}moveShort`)}
        </Button>
      )}
      <AccountMenu account={account} actions={actions} canWrite={canWrite} />
    </chakra.span>
  );
}
