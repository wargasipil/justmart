import { chakra, Text } from "@chakra-ui/react";
import { Link } from "react-router";

const RouterLink = chakra(Link);

export interface Line {
  id: string;
  label: string;
  value: string;
  // to makes the line a link to its page.
  to?: string;
  // spoken replaces what a screen reader says for the line.
  spoken?: string;
}

export interface LineListProps {
  lines: readonly Line[];
  // quiet shows the value small and muted (a time) instead of bold.
  quiet?: boolean;
  empty: string;
  loading?: boolean;
  testId?: string;
}

// LineList is a short list of a dashboard card: a label at the left and its
// figure at the right, a line between rows (best sellers, per cashier,
// recent activity).
export function LineList({ lines, quiet = false, empty, loading = false, testId }: LineListProps) {
  if (lines.length === 0) {
    return (
      <Text textStyle="sm" color="ink.muted" data-testid={testId}>
        {loading ? "" : empty}
      </Text>
    );
  }
  const row = { display: "flex", alignItems: "baseline", gap: "3", py: "2", textStyle: "sm", color: "ink" } as const;
  return (
    <chakra.ul listStyleType="none" m="0" p="0" data-testid={testId}>
      {lines.map((line, i) => {
        const inner = (
          <>
            <chakra.span flex="1" minW="0" truncate>
              {line.label}
            </chakra.span>
            <chakra.span
              flexShrink="0"
              fontVariantNumeric="tabular-nums"
              fontWeight={quiet ? "normal" : "semibold"}
              textStyle={quiet ? "xs" : undefined}
              color={quiet ? "ink.muted" : undefined}
            >
              {line.value}
            </chakra.span>
          </>
        );
        return (
          <chakra.li key={line.id} borderTopWidth={i === 0 ? "0" : "1px"} borderColor="border">
            {line.to ? (
              <RouterLink to={line.to} aria-label={line.spoken} {...row} _hover={{ bg: "bg.muted" }}>
                {inner}
              </RouterLink>
            ) : (
              <chakra.div aria-label={line.spoken} {...row}>
                {inner}
              </chakra.div>
            )}
          </chakra.li>
        );
      })}
    </chakra.ul>
  );
}
