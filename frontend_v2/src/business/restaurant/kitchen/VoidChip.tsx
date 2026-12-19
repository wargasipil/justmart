import { chakra } from "@chakra-ui/react";
import { BanIcon } from "lucide-react";
import { useMemo } from "react";
import { useTranslation } from "react-i18next";
import { useNavigate } from "react-router";

import { MK, periodFrom } from "./model";
import { useVoidCount } from "./queries";

// VoidChip is Pesanan's "Batal setelah ke dapur N" (pack slot orderListLinks,
// card R8, mockup resto_orders_1): today's BATAL count; it opens the void log.
export function VoidChip() {
  const { t } = useTranslation();
  const navigate = useNavigate();
  const from = useMemo(() => periodFrom("today", new Date()), []);
  const n = useVoidCount(from).data ?? 0;
  return (
    <chakra.button
      type="button"
      display="inline-flex"
      alignItems="center"
      gap="1.5"
      h="8"
      px="3"
      rounded="full"
      borderWidth="1px"
      borderColor="border"
      bg="surface"
      textStyle="sm"
      _hover={{ bg: "bg.muted" }}
      onClick={() => navigate("/voids")}
      data-testid="orders-voids"
    >
      <BanIcon size={14} />
      {t(`${MK}voids.title`)}
      <chakra.span color={n > 0 ? "orange.fg" : "ink.muted"} fontWeight="semibold">
        {n}
      </chakra.span>
    </chakra.button>
  );
}
