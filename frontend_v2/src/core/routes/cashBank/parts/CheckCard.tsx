import { chakra, type HTMLChakraProps } from "@chakra-ui/react";

// CheckCard holds the lines of a check (reconciling, counting). It sits
// inside the tab's white card, so it draws no box of its own: a thin line
// under it parts it from the next block.
export function CheckCard(props: HTMLChakraProps<"div">) {
  return <chakra.div borderBottomWidth="1px" borderColor="border" py="1" mb="4" {...props} />;
}
