import { Button, Menu, Portal } from "@chakra-ui/react";
import { CalendarIcon, ChevronDownIcon } from "lucide-react";
import { useTranslation } from "react-i18next";

import { K } from "../format";
import { type Period, PERIODS } from "../model/dashboard";

// PeriodMenu is the header's period button (Hari ini, 7 hari terakhir, Bulan
// ini; a cashier also Bulan lalu, 90 hari terakhir, Tahun ini): the tiles and
// the lists follow it; the owner's 7-day chart stays.
export function PeriodMenu({ value, onChange, periods = PERIODS }: { value: Period; onChange(p: Period): void; periods?: readonly Period[] }) {
  const { t } = useTranslation();
  const text = t(`${K}period.${value}`);
  return (
    <Menu.Root positioning={{ placement: "bottom-end" }}>
      <Menu.Trigger asChild>
        <Button variant="outline" bg="surface" size="sm" aria-label={`${t(`${K}period.label`)}: ${text}`} data-testid="period">
          <CalendarIcon />
          {text}
          <ChevronDownIcon />
        </Button>
      </Menu.Trigger>
      <Portal>
        <Menu.Positioner>
          <Menu.Content minW="44">
            <Menu.RadioItemGroup value={value} onValueChange={(d) => onChange(d.value as Period)}>
              {periods.map((p) => (

                <Menu.RadioItem key={p} value={p} data-testid={`period-${p}`}>
                  {t(`${K}period.${p}`)}
                  <Menu.ItemIndicator />
                </Menu.RadioItem>
              ))}
            </Menu.RadioItemGroup>
          </Menu.Content>
        </Menu.Positioner>
      </Portal>
    </Menu.Root>
  );
}
