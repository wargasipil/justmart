import { Box, Code as InlineCode, Heading, Link, List, Separator, Table, Text } from "@chakra-ui/react";
import type { ComponentProps, ReactNode } from "react";

import { Only, useVariant, W } from "./variant";

// The MDX components: every Markdown element of a page rendered with Chakra
// and the kit's tokens (the kit docs site's set), plus the manual's own:
// <Only>, <W>, <Shot>, <Video>, <Steps>, <Note>, <Roles>. Heading ids come from the
// build (scripts/plugin.mjs remarkHeadingIds), never from the browser, so the
// app's "?" links and the guard test agree with what the page renders.

// A screenshot of the real app (justdev manual-shots), by name: the phone
// shot (390 px) on narrow screens, the desktop one (1280 px) otherwise.
export function Shot({ name, alt }: { name: string; alt: string }) {
  const { type } = useVariant();
  const src = (w: number) => `${import.meta.env.BASE_URL}shots/${type}/${name}-${w}.webp`;
  return (
    <Box as="figure" my="5" data-shot={name}>
      <Box borderWidth="1px" borderColor="border" rounded="md" overflow="hidden" bg="bg.subtle" maxW={{ base: "390px", md: "full" }} mx={{ base: "auto", md: "0" }}>
        <picture>
          <source media="(max-width: 47.99em)" srcSet={src(390)} />
          <img src={src(1280)} alt={alt} loading="lazy" style={{ display: "block", width: "100%", height: "auto" }} />
        </picture>
      </Box>
      <Text as="figcaption" fontSize="sm" color="ink.muted" mt="2">
        {alt}
      </Text>
    </Box>
  );
}

// A FAQ tutorial video (faq/videos/<name>, a recording of the real app,
// `make faq-video`), played in the page. preload="none": nothing is fetched
// until the reader presses play; the poster is one frame of the video.
export function Video({ name, title }: { name: string; title: string }) {
  // Built: one shared copy for both builds at /manual/videos/ (BASE_URL is
  // /manual/<build>/). Dev: Vite serves public/ under the base.
  const src = (ext: string) => `${import.meta.env.BASE_URL}${import.meta.env.DEV ? "" : "../"}videos/${name}.${ext}`;
  return (
    <Box as="figure" my="5" data-video={name}>
      <Box borderWidth="1px" borderColor="border" rounded="md" overflow="hidden" bg="black">
        <video controls preload="none" poster={src("webp")} title={title} style={{ display: "block", width: "100%", height: "auto", aspectRatio: "16 / 9" }}>
          <source src={src("webm")} type="video/webm" />
        </video>
      </Box>
      <Text as="figcaption" fontSize="sm" color="ink.muted" mt="2">
        Video: {title}
      </Text>
    </Box>
  );
}

// A note in a page: a tip or a limit the app enforces.
export function Note({ children, tone = "info" }: { children?: ReactNode; tone?: "info" | "warning" }) {
  const warn = tone === "warning";
  return (
    <Box
      borderStartWidth="3px"
      borderColor={warn ? "orange.solid" : "brand.solid"}
      bg={warn ? "orange.subtle" : "brand.subtle"}
      px="4"
      py="1"
      my="4"
      rounded="sm"
      data-note={tone}
    >
      {children}
    </Box>
  );
}

// Who may do what a section describes, in the app's role names.
export function Roles({ children }: { children?: ReactNode }) {
  return (
    <Text my="3" fontSize="sm" color="ink.muted" data-roles="">
      <Text as="span" fontWeight="semibold" color="ink">
        Siapa:{" "}
      </Text>
      {children}
    </Text>
  );
}

export const mdxComponents = {
  Only,
  W,
  Shot,
  Video,
  Note,
  Roles,
  h1: (p: ComponentProps<"h1">) => (
    <Heading as="h1" size="3xl" color="ink" mb="2" letterSpacing="tight">
      {p.children}
    </Heading>
  ),
  h2: (p: ComponentProps<"h2">) => (
    <Heading as="h2" id={p.id} size="xl" color="ink" mt="10" mb="3" scrollMarginTop="20">
      {p.children}
    </Heading>
  ),
  h3: (p: ComponentProps<"h3">) => (
    <Heading as="h3" id={p.id} size="md" color="ink" mt="6" mb="2" scrollMarginTop="20">
      {p.children}
    </Heading>
  ),
  p: (p: ComponentProps<"p">) => (
    <Text my="3" lineHeight="1.75" color="ink">
      {p.children}
    </Text>
  ),
  a: ({ href = "", children }: ComponentProps<"a">) => {
    const external = /^https?:/.test(href);
    return (
      <Link
        href={href}
        color="brand.fg"
        textDecoration="underline"
        textUnderlineOffset="3px"
        target={external ? "_blank" : undefined}
        rel={external ? "noreferrer" : undefined}
      >
        {children}
      </Link>
    );
  },
  ul: (p: ComponentProps<"ul">) => (
    <List.Root as="ul" ps="5" my="3" gap="1.5" lineHeight="1.7">
      {p.children}
    </List.Root>
  ),
  ol: (p: ComponentProps<"ol">) => (
    <List.Root as="ol" ps="5" my="3" gap="1.5" lineHeight="1.7">
      {p.children}
    </List.Root>
  ),
  li: (p: ComponentProps<"li">) => <List.Item>{p.children}</List.Item>,
  code: (p: ComponentProps<"code">) => (
    <InlineCode size="sm" variant="subtle" colorPalette="gray">
      {p.children}
    </InlineCode>
  ),
  hr: () => <Separator my="8" />,
  blockquote: (p: ComponentProps<"blockquote">) => (
    <Box borderStartWidth="3px" borderColor="brand.solid" bg="brand.subtle" px="4" py="1" my="4" rounded="sm">
      {p.children}
    </Box>
  ),
  table: (p: ComponentProps<"table">) => (
    <Table.ScrollArea borderWidth="1px" borderColor="border" rounded="md" my="4">
      <Table.Root size="sm">{p.children}</Table.Root>
    </Table.ScrollArea>
  ),
  thead: (p: ComponentProps<"thead">) => <Table.Header>{p.children}</Table.Header>,
  tbody: (p: ComponentProps<"tbody">) => <Table.Body>{p.children}</Table.Body>,
  tr: (p: ComponentProps<"tr">) => <Table.Row>{p.children}</Table.Row>,
  th: (p: ComponentProps<"th">) => <Table.ColumnHeader>{p.children}</Table.ColumnHeader>,
  td: (p: ComponentProps<"td">) => <Table.Cell verticalAlign="top">{p.children}</Table.Cell>,
};
