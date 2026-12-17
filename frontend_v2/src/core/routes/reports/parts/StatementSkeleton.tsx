import { Stack } from "@chakra-ui/react";
import { SanSkeleton } from "@wargasipil/san-ui-kit";

// StatementSkeleton is the statement's shape while it loads: the centred
// heading, then the rows.
export function StatementSkeleton() {
  return (
    <Stack gap="4" p="6" borderWidth="1px" borderRadius="l3" bg="bg">
      <Stack gap="2" align="center">
        <SanSkeleton shape="line" w="30%" />
        <SanSkeleton shape="line" w="45%" />
        <SanSkeleton shape="line" w="25%" />
      </Stack>
      <SanSkeleton shape="line" lines={14} />
    </Stack>
  );
}
