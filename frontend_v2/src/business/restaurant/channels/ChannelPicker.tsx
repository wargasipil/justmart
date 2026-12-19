import { Box, Button, Flex, Input, Stack, Text } from "@chakra-ui/react";
import { BikeIcon, WalletIcon } from "lucide-react";
import { useTranslation } from "react-i18next";

import type { SalesChannel } from "@gen/pos_iface/v1/channel_pb";

import { CK } from "./model";

const K = `${CK}kasir.`;

export interface ChannelPickerProps {
  channels: readonly SalesChannel[];
  value: string;
  onChange(id: string): void;
  ref_: string;
  onRef(v: string): void;
  onRefCommit(): void;
}

// ChannelPicker: under Ojol in the Kasir resto (card R9), which platform the
// order came in on (it prices the bill for that channel), and the
// platform's order number to find it again. No channel set up = nothing here
// (Ojol is then an ordinary take-away paid at the till).
export function ChannelPicker({ channels, value, onChange, ref_, onRef, onRefCommit }: ChannelPickerProps) {
  const { t } = useTranslation();
  if (channels.length === 0) return null;
  const current = channels.find((c) => c.id === value);
  return (
    <Stack gap="2" data-testid="kasir-channels">
      <Flex gap="1.5" wrap="wrap" role="radiogroup" aria-label={t(`${K}channel`)}>
        {channels.map((c) => {
          const on = c.id === value;
          return (
            <Button
              key={c.id}
              size="xs"
              variant={on ? "solid" : "outline"}
              colorPalette={on ? "brand" : "gray"}
              role="radio"
              aria-checked={on}
              onClick={() => !on && onChange(c.id)}
              data-testid={`kasir-channel-${c.name}`}
            >
              <BikeIcon />
              {c.name}
            </Button>
          );
        })}
      </Flex>
      {current ? (
        <Input
          size="sm"
          value={ref_}
          maxLength={40}
          placeholder={t(`${K}refPlaceholder`, { channel: current.name })}
          aria-label={t(`${K}ref`, { channel: current.name })}
          onChange={(e) => onRef(e.currentTarget.value)}
          onBlur={onRefCommit}
          onKeyDown={(e) => {
            if (e.key === "Enter") e.currentTarget.blur();
          }}
          data-testid="kasir-channel-ref"
        />
      ) : (
        <Text textStyle="xs" color="orange.fg" data-testid="kasir-channel-pick">
          {t(`${K}pick`)}
        </Text>
      )}
    </Stack>
  );
}

// ChannelPaid: the pay block of an order with a channel: the platform pays
// the whole bill into its wallet, so there is no method and no change.
export function ChannelPaid({ channel, account }: { channel: string; account: string }) {
  const { t } = useTranslation();
  return (
    <Flex align="center" gap="3" borderWidth="1px" borderColor="brand.muted" bg="brand.subtle" rounded="md" px="3" py="2.5" data-testid="kasir-channel-paid">
      <Box color="brand.fg">
        <WalletIcon size={18} />
      </Box>
      <Box minW="0">
        <Text textStyle="sm" fontWeight="semibold">
          {t(`${K}paidBy`, { channel })}
        </Text>
        <Text textStyle="xs" color="ink.muted">
          {account ? t(`${K}moneyTo`, { account }) : t(`${K}moneyToChannel`)}
        </Text>
      </Box>
    </Flex>
  );
}
