import { chakra } from "@chakra-ui/react";
import type { ReactNode } from "react";

export interface CheckRowProps {
  label: ReactNode;
  // hint is a small line under the label.
  hint?: ReactNode;
  children: ReactNode;
  // strong makes the value bigger (the difference).
  strong?: boolean;
}

// CheckRow is one line of a check (reconciling, counting): the label on the
// left, the value or its field on the right, a thin line under it.
export function CheckRow({ label, hint, children, strong = false }: CheckRowProps) {
  return (
    <chakra.div
      display="flex"
      alignItems="center"
      justifyContent="space-between"
      gap="4"
      py="3"
      borderBottomWidth="1px"
      borderColor="border"
      _last={{ borderBottomWidth: "0" }}
      fontVariantNumeric="tabular-nums"
    >
      <chakra.div minW="0">
        <chakra.div textStyle="sm" color="ink">
          {label}
        </chakra.div>
        {hint && (
          <chakra.div textStyle="xs" color="ink.muted">
            {hint}
          </chakra.div>
        )}
      </chakra.div>
      <chakra.div textAlign="end" fontWeight={strong ? "bold" : "semibold"} textStyle={strong ? "lg" : "sm"} color="ink">
        {children}
      </chakra.div>
    </chakra.div>
  );
}
