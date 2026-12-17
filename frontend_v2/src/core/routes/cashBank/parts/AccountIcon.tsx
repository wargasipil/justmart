import { chakra } from "@chakra-ui/react";
import { BanknoteIcon, LandmarkIcon, type LucideIcon, SmartphoneIcon } from "lucide-react";

import type { AccountType } from "../ledger";

// The icon of each account type: a banknote for cash, a bank for a bank
// account, a phone for a digital wallet.
export const typeIcon: Record<AccountType, LucideIcon> = { cash: BanknoteIcon, bank: LandmarkIcon, wallet: SmartphoneIcon };

const boxOf = { sm: "7", md: "9" } as const;

// AccountIcon is an account's type as a flat Lucide icon in the brand colour
// on its soft square, leading a row, a card or a choice in a form.
export function AccountIcon({ type, size = "md" }: { type: AccountType; size?: "sm" | "md" }) {
  const Icon = typeIcon[type];
  return (
    <chakra.span
      display="flex"
      alignItems="center"
      justifyContent="center"
      flexShrink={0}
      boxSize={boxOf[size]}
      rounded="md"
      bg="brand.subtle"
      color="brand.fg"
      aria-hidden
    >
      <Icon size={size === "md" ? 18 : 15} />
    </chakra.span>
  );
}
