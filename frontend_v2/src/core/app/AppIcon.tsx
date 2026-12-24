import { chakra } from "@chakra-ui/react";

// AppIcon is Justmart's app icon (a receipt with a green check on the indigo
// getresolved tile): the same icon in every shop type, light or dark, and the
// same as the browser tab, justmart.exe and the phone home screen. The files
// are rendered from branding/justmart-icon{,-small}.svg (`make icons`): the
// SMALL drawing up to 32 px, the FULL one above (the full drawing's thin lines
// turn muddy at a sidebar's 28 px).
export const APP_ICON_SMALL = "/favicon.svg";
export const APP_ICON_FULL = "/app-icon.svg";

export function AppIcon({ size = "7" }: { size?: "7" | "12" }) {
  return (
    <chakra.img
      src={size === "7" ? APP_ICON_SMALL : APP_ICON_FULL}
      alt=""
      aria-hidden
      data-testid="app-icon"
      boxSize={size}
      flexShrink={0}
      draggable={false}
    />
  );
}
