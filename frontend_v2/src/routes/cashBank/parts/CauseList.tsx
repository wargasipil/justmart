import { Checkbox, chakra } from "@chakra-ui/react";
import type { TFunction } from "i18next";
import { useTranslation } from "react-i18next";

import { signed, useLang } from "../format";
import type { Cause } from "../reconcile";
import { whenText } from "../statementColumns";
import { describe } from "../words";

// causeText words a cause (the movement's description).
export const causeText = (c: Cause, t: TFunction): string => describe(c.txn, t).main;

export interface CauseListProps {
  causes: readonly Cause[];
  ticked: ReadonlySet<string>;
  onToggle(id: string): void;
}

// CauseList lists the likely causes of a difference, each with a check box:
// the last movements before now (they may not have reached the bank yet).
// Ticking one says it explains part of the difference; the panel shows what
// is left and puts the ticked ones in the note.
export function CauseList({ causes, ticked, onToggle }: CauseListProps) {
  const { t } = useTranslation();
  const lang = useLang();
  return (
    <chakra.ul listStyleType="none" m="0" p="0">
      {causes.map((c) => {
        const tag = whenText(c.txn.occurredAt, lang);
        return (
          <chakra.li key={c.id} borderBottomWidth="1px" borderColor="border" _last={{ borderBottomWidth: "0" }}>
            <Checkbox.Root
              checked={ticked.has(c.id)}
              onCheckedChange={() => onToggle(c.id)}
              colorPalette="brand"
              display="grid"
              gridTemplateColumns={{ base: "auto 1fr auto", md: "auto 9rem 1fr auto" }}
              alignItems="center"
              columnGap="3"
              w="full"
              py="3"
              cursor="pointer"
            >
              <Checkbox.HiddenInput />
              <Checkbox.Control />
              <chakra.span hideBelow="md" textStyle="xs" fontFamily="mono" color="ink.muted">
                {tag}
              </chakra.span>
              <Checkbox.Label fontWeight="normal" textStyle="sm" color="ink">
                {causeText(c, t)}
                <chakra.span hideFrom="md" display="block" textStyle="xs" color="ink.muted">
                  {tag}
                </chakra.span>
              </Checkbox.Label>
              <chakra.span
                fontWeight="semibold"
                textStyle="sm"
                fontVariantNumeric="tabular-nums"
                color={c.amount >= 0 ? "green.fg" : "red.fg"}
                whiteSpace="nowrap"
              >
                {signed(c.amount, lang)}
              </chakra.span>
            </Checkbox.Root>
          </chakra.li>
        );
      })}
    </chakra.ul>
  );
}
