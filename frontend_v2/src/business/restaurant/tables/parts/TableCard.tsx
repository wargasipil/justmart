import { Badge, chakra, Flex, Text } from "@chakra-ui/react";
import { ClockIcon } from "lucide-react";
import { useTranslation } from "react-i18next";

import type { DiningTable } from "@gen/pos_iface/v1/table_pb";

import { money } from "../../../../core/routes/pos/words";
import { useLang } from "../../../../core/routes/suppliers/format";
import { type CardState, minutesOpen } from "../model";
import { MT } from "../queries";

const LOOK: Record<CardState, { bg: string; border: string }> = {
  free: { bg: "surface", border: "border" },
  taken: { bg: "brand.subtle/40", border: "brand.solid" },
  long: { bg: "orange.subtle", border: "orange.solid" },
};

// TableCard is one table on the Meja grid (mockup resto_meja_1): its name;
// free = "N kursi" + "Kosong"; taken = guests/seats, the bill's total and how
// long it has been open (amber + "lama" past the setting), plus "Minta bill"
// and "N baru" (dishes not sent to the kitchen yet). Siap N (the kitchen
// screen) comes with card R8.
export function TableCard({ table, state, nowSec, selected, onClick }: { table: DiningTable; state: CardState; nowSec: number; selected: boolean; onClick(): void }) {
  const { t } = useTranslation();
  const lang = useLang();
  const look = LOOK[state];
  const free = state === "free";
  const mins = minutesOpen(table, nowSec);
  return (
    <chakra.button
      type="button"
      textAlign="start"
      display="flex"
      flexDirection="column"
      gap="0.5"
      p="3"
      minH="28"
      rounded="xl"
      bg={look.bg}
      borderWidth={free ? "1px" : "1.5px"}
      borderColor={look.border}
      outline={selected ? "3px solid" : undefined}
      outlineColor={selected ? "brand.muted" : undefined}
      _hover={{ shadow: "sm" }}
      onClick={onClick}
      aria-pressed={selected}
      aria-label={t(`${MT}tableTitle`, { name: table.name })}
      data-testid={`table-${table.name}`}
      data-state={state}
    >
      <Flex justify="space-between" align="start" gap="2" w="full">
        <Text fontWeight="bold" textStyle="xl" lineHeight="1">
          {table.name}
        </Text>
        <Flex gap="1" wrap="wrap" justify="end">
          {/* Card R8: dishes the kitchen finished, waiting to be carried out. */}
          {table.readyCount > 0 && (
            <Badge colorPalette="green" variant="solid" size="sm" data-testid="table-ready">
              {t(`${MT}ready`, { n: table.readyCount })}
            </Badge>
          )}
          {table.billRequested && (
            <Badge colorPalette="orange" variant="solid" size="sm" data-testid="table-bill-asked">
              {t(`${MT}billAsked`)}
            </Badge>
          )}
          {!free && table.unsentCount > 0 && (
            <Badge colorPalette="gray" variant="subtle" size="sm">
              {t(`${MT}unsent`, { n: table.unsentCount })}
            </Badge>
          )}
          {!free && table.itemCount === 0 && (
            <Badge colorPalette="brand" variant="subtle" size="sm">
              {t(`${MT}justOpened`)}
            </Badge>
          )}
          {table.billCount > 1 && (
            <Badge colorPalette="purple" variant="subtle" size="sm">
              {t(`${MT}bills`, { n: table.billCount })}
            </Badge>
          )}
        </Flex>
      </Flex>
      <Text textStyle="xs" color="ink.muted">
        {free ? t(`${MT}seats`, { n: table.seats }) : t(`${MT}guestsOfSeats`, { n: table.guestCount, seats: table.seats })}
      </Text>
      {free ? (
        <Text textStyle="sm" color="ink.subtle" mt="auto">
          {t(`${MT}free`)}
        </Text>
      ) : (
        <>
          <Text fontWeight="bold" textStyle="sm" fontVariantNumeric="tabular-nums" mt="1">
            {table.itemCount > 0 ? money(table.total, lang) : "—"}
          </Text>
          <Flex align="center" gap="1" textStyle="xs" color={state === "long" ? "orange.fg" : "ink.muted"}>
            <ClockIcon size={12} />
            {state === "long" ? t(`${MT}minutesLong`, { n: mins }) : t(`${MT}minutes`, { n: mins })}
          </Flex>
        </>
      )}
    </chakra.button>
  );
}
