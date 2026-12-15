import { Box, Button } from "@chakra-ui/react";
import { ShoppingCartIcon } from "lucide-react";
import { useTranslation } from "react-i18next";
import { Link } from "react-router";

import { K } from "../format";

// OpenPosBar is the cashier's big "Buka kasir" on a phone: a full-width solid
// button stuck just above the shell's bottom bar, with room left under the
// page so nothing hides behind it (kit example shop-dashboard).
export function OpenPosBar() {
  const { t } = useTranslation();
  return (
    <>
      <Box h="16" aria-hidden />
      <Box position="fixed" insetX="0" bottom="var(--san-bottom-bar-height)" zIndex="sticky" px="4" py="2" bg="page" data-testid="open-pos-bar">
        <Button asChild colorPalette="brand" size="lg" w="full">
          <Link to="/pos">
            <ShoppingCartIcon />
            {t(`${K}openPos`)}
          </Link>
        </Button>
      </Box>
    </>
  );
}
