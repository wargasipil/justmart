import { HStack, Stack } from "@chakra-ui/react";
import { SanSkeleton } from "@wargasipil/san-ui-kit";

// TableSkeleton is the loading shape of a stock list (kit loading rule 1).
export function TableSkeleton({ rows = 6 }: { rows?: number }) {
  return (
    <Stack gap="4" py="2">
      {Array.from({ length: rows }, (_, i) => (
        <HStack key={i} gap="3">
          <SanSkeleton shape="line" w="35%" />
          <SanSkeleton shape="line" w="20%" ml="auto" />
          <SanSkeleton shape="line" w="15%" />
        </HStack>
      ))}
    </Stack>
  );
}
