import { Box, chakra, Flex } from "@chakra-ui/react";
import { DetailPage } from "@wargasipil/san-ui-kit";
import { CheckIcon } from "lucide-react";
import { Fragment } from "react";
import { useTranslation } from "react-i18next";

import type { PurchaseOrder } from "@gen/purchasing_iface/v1/order_pb";

import { receivedQty, type Step, stepsOf } from "../model/status";
import { dayMonth, K, receivedText, useLang } from "../words";

const circle = {
  done: { bg: "green.subtle", color: "green.fg", borderColor: "green.subtle" },
  current: { bg: "brand.solid", color: "brand.contrast", borderColor: "brand.solid" },
  todo: { bg: "transparent", color: "ink.muted", borderColor: "border" },
} as const;

// StatusTrack is the card on top of an order's page (kit purchases example):
// its five steps (Draf, Dikirim with its day, Diterima with how much came,
// Dibayar, Selesai); done steps have a green check, the current one an indigo
// number, the rest are grey. On phones the labels sit under the circles.
export function StatusTrack({ o }: { o: PurchaseOrder }) {
  const { t } = useTranslation();
  const lang = useLang();
  const label = (s: Step) => {
    if (s.key === "sent" && o.sentAt) return t(`${K}step.sentOn`, { date: dayMonth(o.sentAt, lang) });
    if (s.key === "received" && (receivedQty(o) > 0 || s.state === "current")) return t(`${K}step.receivedOf`, { n: receivedText(t, o, lang) });
    return t(`${K}step.${s.key}`);
  };
  const steps = stepsOf(o);
  return (
    <DetailPage.Card label={t(`${K}track`)} py={{ base: "3", md: "3" }} mb="4" data-testid="po-track">
      <Flex as="ol" listStyleType="none" m="0" p="0" align={{ base: "flex-start", md: "center" }} gap={{ base: "1", md: "3" }}>
        {steps.map((s, i) => (
          <Fragment key={s.key}>
            {i > 0 && (
              <Box
                aria-hidden
                flex="1"
                minW="2"
                h="2px"
                mt={{ base: "3", md: "0" }}
                bg={s.state === "done" || steps[i - 1]!.state === "done" ? "green.muted" : "border"}
              />
            )}
            <chakra.li
              display="flex"
              flexDirection={{ base: "column", md: "row" }}
              alignItems="center"
              gap={{ base: "1", md: "2" }}
              flexShrink={0}
              maxW={{ base: "16", md: "none" }}
              aria-current={s.state === "current" ? "step" : undefined}
              data-state={s.state}
              data-testid={`step-${s.key}`}
            >
              <chakra.span
                display="inline-flex"
                alignItems="center"
                justifyContent="center"
                boxSize="6"
                rounded="full"
                borderWidth="1px"
                textStyle="xs"
                fontWeight="semibold"
                {...circle[s.state]}
              >
                {s.state === "done" ? <CheckIcon size={14} /> : i + 1}
              </chakra.span>
              <chakra.span
                textStyle={{ base: "xs", md: "sm" }}
                textAlign="center"
                color={s.state === "current" ? "brand.fg" : s.state === "done" ? "ink" : "ink.muted"}
                fontWeight={s.state === "current" ? "semibold" : "normal"}
              >
                {label(s)}
              </chakra.span>
            </chakra.li>
          </Fragment>
        ))}
      </Flex>
    </DetailPage.Card>
  );
}
