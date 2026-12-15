import { HStack, Stack } from "@chakra-ui/react";
import { SanSkeleton } from "@wargasipil/san-ui-kit";

// TableSkeleton is the loading shape of a list: rows with a picture, a name
// and a few cells (kit loading rule 1).
export function TableSkeleton({ rows = 6, picture = true }: { rows?: number; picture?: boolean }) {
  return (
    <Stack gap="4" py="2">
      {Array.from({ length: rows }, (_, i) => (
        <HStack key={i} gap="3">
          {picture && <SanSkeleton shape="block" boxSize="8" flexShrink={0} />}
          <SanSkeleton shape="line" w="35%" />
          <SanSkeleton shape="line" w="20%" ml="auto" />
          <SanSkeleton shape="line" w="15%" />
        </HStack>
      ))}
    </Stack>
  );
}

// TilesSkeleton stands for a row of summary tiles.
export function TilesSkeleton({ count = 3 }: { count?: number }) {
  return (
    <HStack gap="3" mb="5">
      {Array.from({ length: count }, (_, i) => (
        <SanSkeleton key={i} shape="block" h="20" flex="1" />
      ))}
    </HStack>
  );
}
