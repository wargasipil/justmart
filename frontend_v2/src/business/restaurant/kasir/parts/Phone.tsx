import { Box, Button, chakra, Flex, HStack, IconButton, Menu, Portal, SimpleGrid, Stack, Text } from "@chakra-ui/react";
import { ChevronLeftIcon, ChevronRightIcon, ClipboardListIcon, EllipsisVerticalIcon, PlusIcon, XIcon } from "lucide-react";
import type { ReactNode } from "react";
import { useTranslation } from "react-i18next";

import { queueLabel } from "../../../../core/routes/pos/parts/OpenOrders";
import { useLang } from "../../../../core/routes/suppliers/format";
import { money } from "../../../../core/routes/pos/words";
import { BillTotals, OrderTypes } from "./Bill";
import { MenuGrid, type MenuGridProps } from "./MenuGrid";
import { Cash, MainButton, Methods, SplitLink } from "./PayBlock";
import { ChannelPaid, ChannelPicker } from "../../channels/ChannelPicker";
import type { Kasir } from "../useKasir";
import { KR } from "../useKasir";

// TopBar: the phone screen's title bar (back, title, the menu at the end).
export function TopBar({ title, onBack, back, end }: { title: string; onBack(): void; back: "close" | "back"; end?: ReactNode }) {
  const { t } = useTranslation();
  return (
    <Flex as="header" align="center" gap="1" px="2" h="12" bg="surface" borderBottomWidth="1px" borderColor="border" position="sticky" top="0" zIndex="docked" flexShrink={0}>
      <IconButton variant="ghost" aria-label={t(back === "close" ? "v2.pos.exit" : `${KR}back`)} onClick={onBack} data-testid={back === "close" ? "pos-exit" : "kasir-back"}>
        {back === "close" ? <XIcon /> : <ChevronLeftIcon />}
      </IconButton>
      <Text as="h1" fontWeight="bold" truncate data-testid="kasir-title">
        {title}
      </Text>
      <HStack ms="auto" gap="1.5" minW="0">
        {end}
      </HStack>
    </Flex>
  );
}

// BottomBar: the screen's actions, pinned above the phone's safe area.
export function BottomBar({ children }: { children: ReactNode }) {
  return (
    <Box position="fixed" insetX="0" bottom="0" p="3" pb="calc(0.75rem + env(safe-area-inset-bottom))" bg="surface" borderTopWidth="1px" borderColor="border" zIndex="sticky">
      {children}
    </Box>
  );
}

export interface PhoneKasirProps {
  k: Kasir;
  grid: Omit<MenuGridProps, "compact">;
  head: ReactNode;
  lines: ReactNode;
  waiting: ReactNode;
  warehouse: ReactNode;
  shift: ReactNode;
  onExit(): void;
  // A table's bill (Meja, card R7): the screens' title ("Meja 4") and no
  // order type (a table is Makan di sini).
  table?: string;
}

// PhoneKasir is the Kasir resto on a phone (a warung with only a phone):
// Menu (tap a dish; one with options opens the options dialog) -> Pesanan
// (order type, name, lines with options and notes) -> Bayar (method, amount,
// change; then the ticket goes to the kitchen). Bayar nanti: Pesanan ends in
// "Kirim ke dapur", and Belum bayar is in the menu.
export function PhoneKasir({ k, grid, head, lines, waiting, warehouse, shift, onExit, table }: PhoneKasirProps) {
  const { t } = useTranslation();
  const lang = useLang();
  const q = queueLabel(k.sale?.queueNo ?? 0);
  const title = (key: string) => (table ? table : q ? t(`${KR}${key}`, { no: q }) : t(`${KR}${key}New`));
  const menuEnd = (
    <>
      {shift}
      {warehouse}
      {k.payLater && (
        <Menu.Root positioning={{ placement: "bottom-end" }}>
          <Menu.Trigger asChild>
            <IconButton variant="ghost" size="sm" aria-label={t(`${KR}more`)} data-testid="kasir-more">
              <EllipsisVerticalIcon />
            </IconButton>
          </Menu.Trigger>
          <Portal>
            <Menu.Positioner>
              <Menu.Content minW="48">
                <Menu.Item value="waiting" onClick={() => k.setStep("waiting")} data-testid="kasir-waiting">
                  <ClipboardListIcon />
                  {t(`${KR}waiting`, { n: k.openOrders.length })}
                </Menu.Item>
              </Menu.Content>
            </Menu.Positioner>
          </Portal>
        </Menu.Root>
      )}
    </>
  );

  if (k.step === "waiting") {
    return (
      <>
        <TopBar title={t("v2.pos.open.waitingTab")} back="back" onBack={() => k.setStep("menu")} />
        <Box p="3">{waiting}</Box>
      </>
    );
  }

  if (k.step === "order") {
    return (
      <>
        <TopBar title={title("orderTitle")} back="back" onBack={() => k.setStep("menu")} />
        <Stack gap="3" p="3" pb="28" data-testid="kasir-order">
          {!table && <OrderTypes value={k.kind} onChange={k.pickKind} />}
          {!table && k.kind === "ojol" && (
            <ChannelPicker channels={k.channels} value={k.channelId} onChange={k.setChannel} ref_={k.channelRef} onRef={k.setChannelRef} onRefCommit={k.commitRef} />
          )}
          {head}
          <Box bg="surface" borderWidth="1px" borderColor="border" rounded="lg" px="3">
            {lines}
          </Box>
          <Box bg="surface" borderWidth="1px" borderColor="border" rounded="lg" p="3">
            <BillTotals sale={k.sale} items={k.items} big={false} />
          </Box>
        </Stack>
        <BottomBar>
          <SimpleGrid columns={2} gap="2">
            <Button variant="outline" size="lg" onClick={() => k.setStep("menu")} data-testid="kasir-add-more">
              <PlusIcon />
              {t(`${KR}addMore`)}
            </Button>
            {k.sendsFirst ? (
              <MainButton k={k} keyHint={false} />
            ) : (
              <Button colorPalette="brand" size="lg" disabled={k.items === 0} onClick={() => k.setStep("pay")} data-testid="kasir-to-pay">
                {t(`${KR}payTotal`, { total: money(k.total, lang) })}
              </Button>
            )}
          </SimpleGrid>
        </BottomBar>
      </>
    );
  }

  if (k.step === "pay") {
    return (
      <>
        <TopBar title={title("payTitle")} back="back" onBack={() => k.setStep("order")} />
        <Stack gap="3" p="3" pb="28" data-testid="kasir-paysheet">
          <Box bg="surface" borderWidth="1px" borderColor="border" rounded="lg" p="4" textAlign="center">
            <Text textStyle="sm" color="ink.muted">
              {t(`${KR}total`)}
            </Text>
            <Text textStyle="3xl" fontWeight="bold" fontVariantNumeric="tabular-nums" data-testid="kasir-total">
              {money(k.total, lang)}
            </Text>
            <Text textStyle="xs" color="ink.muted">
              {[t(`${KR}items`, { n: k.items }), k.channelName || t(`${KR}type.${k.kind}`), k.name.trim()].filter(Boolean).join(" · ")}
            </Text>
          </Box>
          {k.viaChannel ? (
            <ChannelPaid channel={k.channelName} account={k.channelAccount} />
          ) : (
            <>
              <Methods value={k.method} onChange={k.setMethod} />
              {k.method === "cash" && (
                <Stack gap="3">
                  <Cash k={k} columns={2} />
                </Stack>
              )}
            </>
          )}
          <SplitLink k={k} />
        </Stack>
        <BottomBar>
          <MainButton k={k} keyHint={false} />
        </BottomBar>
      </>
    );
  }

  return (
    <>
      <TopBar title={table ?? (q ? t(`${KR}phoneTitle`, { no: q }) : t("v2.pos.title"))} back="close" onBack={onExit} end={menuEnd} />
      <Box p="3" pb="28">
        <MenuGrid {...grid} compact />
      </Box>
      <BottomBar>
        <chakra.button
          type="button"
          w="full"
          display="flex"
          alignItems="center"
          gap="3"
          px="4"
          py="3"
          rounded="xl"
          bg="brand.solid"
          color="brand.contrast"
          disabled={k.items === 0}
          opacity={k.items === 0 ? 0.6 : 1}
          onClick={() => k.setStep("order")}
          data-testid="kasir-view-order"
        >
          <chakra.span display="flex" alignItems="center" justifyContent="center" boxSize="7" rounded="md" bg="whiteAlpha.300" fontWeight="bold">
            {k.items}
          </chakra.span>
          <chakra.span fontWeight="semibold">{t(`${KR}viewOrder`)}</chakra.span>
          <chakra.span ms="auto" fontWeight="bold" fontVariantNumeric="tabular-nums">
            {money(k.total, lang)}
          </chakra.span>
          <ChevronRightIcon size={18} />
        </chakra.button>
      </BottomBar>
    </>
  );
}
