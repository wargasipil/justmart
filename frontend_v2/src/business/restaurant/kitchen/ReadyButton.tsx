import { Badge, Box, Button, Popover, Portal } from "@chakra-ui/react";
import { BellRingIcon } from "lucide-react";
import { useState } from "react";
import { useTranslation } from "react-i18next";

import type { ReadyOrder } from "@gen/pos_iface/v1/kitchen_pb";

import { MK } from "./model";
import { useReady } from "./queries";
import { ReadyList } from "./Ready";

// ReadyButton is Meja's "Siap N" (card R8): the orders the kitchen finished,
// waiting to be carried out. A Pelayan's Meja has no top bar, so this is
// their bell; tapping an order opens its table, "Antar" marks it Diantar.
export function ReadyButton({ onOpen, size = "sm" }: { onOpen?: (o: ReadyOrder) => void; size?: "sm" | "xs" }) {
  const { t } = useTranslation();
  const q = useReady();
  const [open, setOpen] = useState(false);
  const orders = q.data ?? [];
  return (
    <Popover.Root open={open} onOpenChange={(e) => setOpen(e.open)} positioning={{ placement: "bottom-end" }}>
      <Popover.Trigger asChild>
        <Button size={size} variant={orders.length > 0 ? "solid" : "outline"} colorPalette={orders.length > 0 ? "green" : "gray"} data-testid="meja-ready">
          <BellRingIcon />
          {t(`${MK}readyButton`)}
          {orders.length > 0 && (
            <Badge size="sm" variant="solid" colorPalette="whiteAlpha" bg="white" color="green.fg" rounded="full">
              {orders.length}
            </Badge>
          )}
        </Button>
      </Popover.Trigger>
      <Portal>
        <Popover.Positioner>
          <Popover.Content w="20rem" maxW="calc(100vw - 1rem)">
            <Popover.Header fontWeight="semibold">{t(`${MK}readyTitle`)}</Popover.Header>
            <Box maxH="60vh" overflowY="auto">
              <ReadyList
                orders={orders}
                onOpen={
                  onOpen &&
                  ((o) => {
                    setOpen(false);
                    onOpen(o);
                  })
                }
              />
            </Box>
          </Popover.Content>
        </Popover.Positioner>
      </Portal>
    </Popover.Root>
  );
}
