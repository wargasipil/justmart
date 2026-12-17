import { chakra } from "@chakra-ui/react";

// CodeText keeps a code (SKU, batch number) on one line in a narrow table
// cell: an ellipsis when it does not fit, the whole code as a tooltip. A
// code broken mid-way ("TI-" / "38199974027") reads as two values.
export function CodeText({ value, maxW = "11rem" }: { value: string; maxW?: string }) {
  return (
    <chakra.span display="inline-block" maxW={maxW} whiteSpace="nowrap" overflow="hidden" textOverflow="ellipsis" verticalAlign="bottom" title={value}>
      {value}
    </chakra.span>
  );
}
