import { chakra, Link, Stack } from "@chakra-ui/react";
import type { ReactNode } from "react";
import { Link as RouterLink } from "react-router";

export interface NameCellProps {
  picture: ReactNode;
  name: string;
  sku: string;
  // to links the name to the product's page.
  to: string;
  // muted lines under the SKU (phones: category and price).
  lines?: readonly string[];
  // open: this row's product is open in the split view (marks the row).
  open?: boolean;
  // onOpen: in the split view a plain click on the name opens the panel, like
  // the rest of the row (Ctrl / middle click still opens the full page).
  onOpen?: () => void;
}

// NameCell leads a product's row and card (kit example): the picture, the
// name as a link to the product's page, and the SKU under it.
export function NameCell({ picture, name, sku, to, lines = [], open = false, onOpen }: NameCellProps) {
  return (
    <chakra.span display="flex" alignItems="center" gap="3" minW="0" data-open-row={open ? "" : undefined}>
      {picture}
      <Stack as="span" gap="0" minW="0">
        <Link
          asChild
          color="ink"
          fontWeight="medium"
          truncate
          onClick={(e) => {
            e.stopPropagation();
            if (!onOpen || e.ctrlKey || e.metaKey || e.shiftKey || e.button !== 0) return;
            e.preventDefault();
            onOpen();
          }}
        >
          <RouterLink to={to}>{name}</RouterLink>
        </Link>
        <chakra.span textStyle="xs" color="ink.muted" fontFamily="mono">
          {sku}
        </chakra.span>
        {lines.filter(Boolean).map((line) => (
          <chakra.span key={line} textStyle="xs" color="ink.muted" truncate>
            {line}
          </chakra.span>
        ))}
      </Stack>
    </chakra.span>
  );
}
