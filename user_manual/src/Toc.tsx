import { Box, Link, Stack, Text } from "@chakra-ui/react";

// "Di halaman ini": the page's own table of contents, from its ## and ###
// headings, beside the text on wide screens (from xl). Phones read the page
// top to bottom; the search finds a section directly.

export interface TocItem {
  id: string;
  text: string;
  depth: 2 | 3;
}

export function Toc({ items }: { items: TocItem[] }) {
  if (items.length < 2) return null;
  return (
    <Box as="nav" aria-label="Di halaman ini" hideBelow="xl" position="sticky" top="20" w="56" flexShrink={0} data-testid="toc">
      <Text fontSize="xs" fontWeight="semibold" textTransform="uppercase" letterSpacing="wider" color="ink.muted" mb="2">
        Di halaman ini
      </Text>
      <Stack gap="1.5" borderStartWidth="1px" borderColor="border" ps="3">
        {items.map((h) => (
          <Link key={h.id} href={`#${h.id}`} fontSize="sm" color="ink.muted" ps={h.depth === 3 ? "3" : "0"} _hover={{ color: "brand.fg" }}>
            {h.text}
          </Link>
        ))}
      </Stack>
    </Box>
  );
}
