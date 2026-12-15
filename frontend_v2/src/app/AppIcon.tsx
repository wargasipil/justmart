import { chakra } from "@chakra-ui/react";
import { Pill, Store } from "lucide-react";

import { useBranding } from "../queries/settings";

// AppIcon is Justmart's app icon: the dark rounded square of the kit's app
// icon family, with the store mark in retail and the pill in a pharmacy (the
// same glyphs as the browser tab icon). App icons live in the app, not the kit.
export function AppIcon({ size = "7" }: { size?: "7" | "12" }) {
  const { isPharmacy } = useBranding();
  const Glyph = isPharmacy ? Pill : Store;
  return (
    <chakra.span
      display="flex"
      alignItems="center"
      justifyContent="center"
      boxSize={size}
      rounded={size === "7" ? "md" : "xl"}
      bg="gray.800"
      color="white"
      flexShrink={0}
      aria-hidden
    >
      <Glyph size={size === "7" ? 16 : 26} />
    </chakra.span>
  );
}
