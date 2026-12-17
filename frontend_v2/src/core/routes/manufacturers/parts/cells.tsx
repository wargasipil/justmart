import { chakra, Stack } from "@chakra-ui/react";
import { MailIcon, PackageIcon, PhoneIcon } from "lucide-react";
import type { ReactNode } from "react";

import { initialsOf } from "../form";

// Row and card cells of the manufacturer screens, copied from the kit example
// (NameCell, MakerLogo, ContactCell, MedicineThumb).

export interface NameCellProps {
  // picture leads: the manufacturer's logo, the product's placeholder.
  picture: ReactNode;
  name: string;
  // lines are the small muted lines under the name: the code first (mono).
  lines: readonly ReactNode[];
  strong?: boolean;
  mono?: boolean;
}

export function NameCell({ picture, name, lines, strong = false, mono = true }: NameCellProps) {
  return (
    <chakra.span display="flex" alignItems="center" gap="3" minW="0">
      {picture}
      <Stack as="span" gap="0" minW="0">
        <chakra.span color="ink" fontWeight={strong ? "semibold" : "medium"} truncate>
          {name}
        </chakra.span>
        {lines.map((line, i) => (
          <chakra.span key={i} textStyle="xs" fontWeight="normal" color="ink.muted" fontFamily={mono && i === 0 ? "mono" : undefined}>
            {line}
          </chakra.span>
        ))}
      </Stack>
    </chakra.span>
  );
}

const box = {
  "aria-hidden": true,
  display: "inline-flex",
  alignItems: "center",
  justifyContent: "center",
  flexShrink: 0,
  rounded: "md",
  bg: "brand.subtle",
  color: "brand.fg",
} as const;

// MakerLogo: a manufacturer's initials in a soft brand square (Justmart keeps
// no logo for a manufacturer).
export function MakerLogo({ name, size = "sm" }: { name: string; size?: "sm" | "md" }) {
  return (
    <chakra.span {...box} boxSize={size === "sm" ? "8" : "10"} fontWeight="bold" textStyle={size === "sm" ? "xs" : "sm"}>
      {initialsOf(name)}
    </chakra.span>
  );
}

// ProductThumb: the product's picture placeholder. ListManufacturerProducts
// carries no image version, so no picture can be fetched here.
export function ProductThumb() {
  return (
    <chakra.span {...box} boxSize="8">
      <PackageIcon size={14} />
    </chakra.span>
  );
}

// ContactCell: phone and email, one under the other, a dash when empty.
export function ContactCell({ phone, email, none }: { phone: string; email: string; none: string }) {
  const line = (icon: ReactNode, text: string) => (
    <chakra.span display="flex" alignItems="center" gap="1.5" textStyle="sm" color={text ? "ink" : "ink.muted"}>
      <chakra.span color="brand.fg" display="inline-flex" aria-hidden>
        {icon}
      </chakra.span>
      {text || none}
    </chakra.span>
  );
  return (
    <Stack gap="0.5">
      {line(<PhoneIcon size={13} />, phone)}
      {line(<MailIcon size={13} />, email)}
    </Stack>
  );
}
