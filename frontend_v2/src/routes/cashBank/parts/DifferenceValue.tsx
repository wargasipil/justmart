import { chakra } from "@chakra-ui/react";
import { icons } from "@wargasipil/san-ui-kit";
import { useTranslation } from "react-i18next";

import { K, signed, useLang } from "../format";

// DifferenceValue is the result of a check: "−15.000" in red while the two
// balances differ, a green "Cocok" with a check mark when they agree, a dash
// while there is nothing to compare yet.
export function DifferenceValue({ value }: { value: number | null }) {
  const { t } = useTranslation();
  const lang = useLang();
  if (value === null) return <chakra.span color="ink.muted">–</chakra.span>;
  if (value === 0) {
    return (
      <chakra.span display="inline-flex" alignItems="center" gap="1.5" color="green.fg">
        <icons.passed aria-hidden size={18} />
        {t(`${K}rec.match`)}
      </chakra.span>
    );
  }
  return <chakra.span color="red.fg">{signed(value, lang)}</chakra.span>;
}
