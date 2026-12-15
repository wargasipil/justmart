import { chakra, Flex, Heading, type HTMLChakraProps } from "@chakra-ui/react";
import { ChevronRightIcon } from "lucide-react";
import type { ReactNode } from "react";
import { Link } from "react-router";

const RouterLink = chakra(Link);

export interface PanelProps extends Omit<HTMLChakraProps<"section">, "title"> {
  title: string;
  // link is a small brand link at the title's right ("Analitik >").
  link?: { label: string; to: string };
  action?: ReactNode;
}

// Panel is one white card of a dashboard (kit example shop-dashboard): its
// title (and a link) on top, the content under it.
export function Panel({ title, link, action, children, ...rest }: PanelProps) {
  return (
    <chakra.section bg="surface" borderWidth="1px" borderColor="border" rounded="lg" p="4" minW="0" {...rest}>
      <Flex align="center" justify="space-between" gap="3" mb="3">
        <Heading as="h2" textStyle="md" fontWeight="semibold" color="ink">
          {title}
        </Heading>
        {link && (
          <RouterLink
            to={link.to}
            display="inline-flex"
            alignItems="center"
            gap="0.5"
            textStyle="sm"
            fontWeight="medium"
            color="brand.fg"
            _hover={{ textDecoration: "underline" }}
          >
            {link.label}
            <ChevronRightIcon size={14} aria-hidden />
          </RouterLink>
        )}
        {action}
      </Flex>
      {children}
    </chakra.section>
  );
}
