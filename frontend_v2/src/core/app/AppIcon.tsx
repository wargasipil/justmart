import { chakra } from "@chakra-ui/react";

import { usePack } from "../pack/active";

// AppIcon is Justmart's app icon: the dark rounded square of the kit's app
// icon family, with the active pack's glyph (the store mark in retail, the
// pill in a pharmacy; the same as the browser tab icon). App icons live in the
// app, not the kit.
export function AppIcon({ size = "7" }: { size?: "7" | "12" }) {
  const Glyph = usePack().brand.icon;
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
