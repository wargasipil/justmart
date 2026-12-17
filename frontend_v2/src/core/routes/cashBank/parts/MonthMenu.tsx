import { Button, Menu, Portal } from "@chakra-ui/react";
import { dateNames, formatMonth, icons } from "@wargasipil/san-ui-kit";
import { useTranslation } from "react-i18next";

import { K, useLang } from "../format";
import { type Month, monthKey } from "../time";

export interface MonthMenuProps {
  months: readonly Month[];
  value: Month;
  onChange(month: Month): void;
}

// MonthMenu picks the month a statement shows ("Des 2026"), from the
// account's opening month to this month, newest first.
export function MonthMenu({ months, value, onChange }: MonthMenuProps) {
  const { t } = useTranslation();
  const lang = useLang();
  const short = (m: Month) => `${dateNames[lang].months[m.month - 1]} ${m.year}`;
  const pick = (key: string) => {
    const m = months.find((x) => monthKey(x) === key);
    if (m) onChange(m);
  };
  return (
    <Menu.Root positioning={{ placement: "bottom-end" }} onSelect={({ value: key }) => pick(key)}>
      <Menu.Trigger asChild>
        <Button size="sm" variant="outline" aria-label={t(`${K}statement.month`, { month: short(value) })}>
          <icons.calendar />
          {short(value)}
        </Button>
      </Menu.Trigger>
      <Portal>
        <Menu.Positioner>
          <Menu.Content minW="40" maxH="72" overflowY="auto">
            {months.map((m) => (
              <Menu.Item key={monthKey(m)} value={monthKey(m)} fontWeight={monthKey(m) === monthKey(value) ? "semibold" : undefined}>
                {formatMonth(m.year, m.month, lang)}
              </Menu.Item>
            ))}
          </Menu.Content>
        </Menu.Positioner>
      </Portal>
    </Menu.Root>
  );
}
