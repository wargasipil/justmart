import { chakra, Stack } from "@chakra-ui/react";
import type { ReactNode } from "react";

import { initialsOf } from "../format";

// Initials stand for a supplier's logo (Justmart keeps no logo): its
// initials in a soft brand square. Copied from the kit example.
export function Initials({ name, size = "sm" }: { name: string; size?: "sm" | "md" }) {
  return (
    <chakra.span
      aria-hidden
      display="inline-flex"
      alignItems="center"
      justifyContent="center"
      flexShrink={0}
      boxSize={size === "sm" ? "8" : "10"}
      rounded="md"
      bg="brand.subtle"
      color="brand.fg"
      fontWeight="bold"
      textStyle={size === "sm" ? "xs" : "sm"}
    >
      {initialsOf(name)}
    </chakra.span>
  );
}

export interface NameCellProps {
  picture?: ReactNode;
  name: string;
  // lines under the name: the code first (mono), then, on phones, more.
  lines: readonly ReactNode[];
  strong?: boolean;
  mono?: boolean;
}

// NameCell leads a row and a card: the picture, the name, the code under it.
export function NameCell({ picture, name, lines, strong = false, mono = true }: NameCellProps) {
  return (
    <chakra.span display="flex" alignItems="center" gap="3" minW="0">
      {picture}
      <Stack as="span" gap="0" minW="0">
        <chakra.span color="ink" fontWeight={strong ? "semibold" : "medium"} truncate>
          {name}
        </chakra.span>
        {lines.map((line, i) => (
          <chakra.span key={i} textStyle="xs" color="ink.muted" fontFamily={mono && i === 0 ? "mono" : undefined}>
            {line}
          </chakra.span>
        ))}
      </Stack>
    </chakra.span>
  );
}
