import { Badge, Box, Button, Flex, HStack, Icon, Link, Spinner, Stack, Text } from "@chakra-ui/react";
import { AppShell, EmptyState, icons, type MenuTree } from "@wargasipil/san-ui-kit";
import {
  BookOpenText,
  Boxes,
  ClipboardList,
  LifeBuoy,
  ShoppingBag,
  Wallet,
  Settings,
  Package,
  type LucideIcon,
} from "lucide-react";
import { type ComponentType, lazy, type MouseEvent, Suspense, useEffect, useMemo, useRef, useState } from "react";
import { loaders, pages, sections, shopType, variantLabel, words } from "virtual:manual-pages";
import searchIndex from "virtual:manual-search";

import { mdxComponents } from "./mdx";
import { hrefOf, slugFromPath } from "./route";
import { loadIndex, search } from "./search";
import { Toc, type TocItem } from "./Toc";
import { VariantContext } from "./variant";

// The manual's frame: the kit's AppShell with the sections and their pages in
// the menu, a search field in the top bar, the page's own table of contents
// on wide screens and prev / next at the foot. Real paths (/manual/apotek/kasir),
// not hash routes: the server's SPA fallback serves every one, and the app's
// "?" links open a page's section directly (#<heading id>).

const BASE = import.meta.env.BASE_URL;
const HOME = pages[0]!.slug;
const VARIANT = { type: shopType, words };

const sectionIcon: Record<string, LucideIcon> = {
  mulai: LifeBuoy,
  penjualan: ShoppingBag,
  produk: Package,
  inventori: Boxes,
  uang: Wallet,
  pengaturan: Settings,
};

type PageComponent = ComponentType<{ components?: Record<string, unknown> }>;
const lazyPages = new Map<string, PageComponent>();

function pageComponent(slug: string): PageComponent | undefined {
  const load = loaders[slug];
  if (!load) return undefined;
  let c = lazyPages.get(slug);
  if (!c) {
    c = lazy(load);
    lazyPages.set(slug, c);
  }
  return c;
}

// The current page, from the address; follows back / forward.
function useSlug(): [string, (to: string) => void] {
  const [slug, setSlug] = useState(() => slugFromPath(location.pathname, BASE, HOME));
  useEffect(() => {
    const onPop = () => setSlug(slugFromPath(location.pathname, BASE, HOME));
    addEventListener("popstate", onPop);
    return () => removeEventListener("popstate", onPop);
  }, []);
  const go = (to: string) => {
    const url = new URL(to, location.href);
    if (url.pathname + url.hash === location.pathname + location.hash) return;
    history.pushState(null, "", url.pathname + url.search + url.hash);
    setSlug(slugFromPath(url.pathname, BASE, HOME));
    if (!url.hash) window.scrollTo(0, 0);
  };
  return [slug, go];
}

// A plain click on a link inside the manual is a client-side navigation (no
// reload); new-tab clicks and links out of the manual behave as links.
function internalHref(event: MouseEvent<HTMLElement>): string | undefined {
  if (event.defaultPrevented || event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return undefined;
  const a = (event.target as HTMLElement).closest("a");
  if (!a || (a.target && a.target !== "_self") || a.hasAttribute("download")) return undefined;
  const url = new URL(a.href, location.href);
  if (url.origin !== location.origin || !url.pathname.startsWith(BASE)) return undefined;
  return url.pathname + url.hash;
}

function Loading() {
  return (
    <HStack gap="3" color="ink.muted" py="10" role="status">
      <Spinner size="sm" color="brand.fg" />
      <Text>Memuat…</Text>
    </HStack>
  );
}

function PrevNext({ index }: { index: number }) {
  const prev = pages[index - 1];
  const next = pages[index + 1];
  return (
    <Flex mt="16" pt="6" borderTopWidth="1px" borderColor="border" gap="4" justify="space-between" wrap="wrap" data-testid="prev-next">
      {prev ? (
        <Button asChild variant="outline" size="sm">
          <a href={hrefOf(BASE, prev.slug, HOME)}>
            <icons.previous />
            {prev.title}
          </a>
        </Button>
      ) : (
        <span />
      )}
      {next && (
        <Button asChild variant="outline" size="sm">
          <a href={hrefOf(BASE, next.slug, HOME)}>
            {next.title}
            <icons.next />
          </a>
        </Button>
      )}
    </Flex>
  );
}

// After a page's MDX has rendered: its headings for the table of contents,
// and a scroll to the section the address names (#<id>).
function Rendered({ onHeadings }: { onHeadings(): void }) {
  useEffect(() => {
    onHeadings();
  }, [onHeadings]);
  return null;
}

function SearchResults({ query, go }: { query: string; go(to: string): void }) {
  const index = useMemo(() => loadIndex(searchIndex), []);
  const hits = useMemo(() => search(index, query), [index, query]);
  return (
    <Stack gap="1" data-testid="search-results">
      <Text fontSize="sm" color="ink.muted" mb="3">
        {hits.length ? `${hits.length} hasil untuk “${query.trim()}”` : `Tidak ada hasil untuk “${query.trim()}”. Coba kata lain.`}
      </Text>
      {hits.map((h) => {
        const href = hrefOf(BASE, h.slug, HOME, h.anchor);
        return (
          <Box
            key={`${h.slug}#${h.anchor}`}
            asChild
            display="block"
            px="3"
            py="2.5"
            rounded="md"
            _hover={{ bg: "bg.subtle" }}
            borderBottomWidth="1px"
            borderColor="border"
          >
            <a
              href={href}
              data-testid="search-hit"
              onClick={(e) => {
                e.preventDefault();
                go(href);
              }}
            >
              <Text fontWeight="semibold" color="brand.fg">
                {h.heading === h.page ? h.page : `${h.page} › ${h.heading}`}
              </Text>
              <Text fontSize="sm" color="ink.muted" lineClamp={2}>
                {h.snippet}
              </Text>
            </a>
          </Box>
        );
      })}
    </Stack>
  );
}

export function App() {
  const [slug, navigate] = useSlug();
  const [query, setQuery] = useState("");
  const [toc, setToc] = useState<TocItem[]>([]);
  const article = useRef<HTMLDivElement>(null);
  const index = pages.findIndex((p) => p.slug === slug);
  const page = pages[index];
  const Page = page ? pageComponent(slug) : undefined;

  const go = (to: string) => {
    setQuery("");
    navigate(to);
  };

  useEffect(() => {
    document.title = page ? `${page.title} · Panduan Justmart` : "Halaman tidak ditemukan · Panduan Justmart";
  }, [page]);

  // Collected once the lazy page rendered (Rendered sits in its Suspense).
  const onHeadings = useMemo(
    () => () => {
      const root = article.current;
      if (!root) return;
      setToc(
        [...root.querySelectorAll<HTMLElement>("h2[id], h3[id]")].map((h) => ({ id: h.id, text: h.textContent ?? "", depth: h.tagName === "H3" ? 3 : 2 })),
      );
      const anchor = decodeURIComponent(location.hash.slice(1));
      if (anchor) document.getElementById(anchor)?.scrollIntoView();
    },
    [],
  );
  useEffect(() => setToc([]), [slug]);
  useEffect(() => {
    const onHash = () => onHeadings();
    addEventListener("hashchange", onHash);
    return () => removeEventListener("hashchange", onHash);
  }, [onHeadings]);

  const menu = useMemo<MenuTree>(
    () =>
      sections.map((s) => {
        const SectionIcon = sectionIcon[s.id] ?? BookOpenText;
        return {
          value: `section-${s.id}`,
          label: s.title,
          icon: <SectionIcon />,
          children: pages.filter((p) => p.section === s.id).map((p) => ({ value: p.slug, label: p.title, href: hrefOf(BASE, p.slug, HOME) })),
        };
      }),
    [],
  );

  const searching = query.trim() !== "";

  return (
    <VariantContext value={VARIANT}>
      <Box
        onClick={(e: MouseEvent<HTMLElement>) => {
          const to = internalHref(e);
          if (!to) return;
          e.preventDefault();
          go(to);
        }}
      >
        <AppShell.Root menu={menu} value={slug} onValueChange={({ value, event }) => {
          const p = pages.find((x) => x.slug === value);
          if (!p) return;
          event.preventDefault();
          go(hrefOf(BASE, p.slug, HOME));
        }}>
          <AppShell.TopBar
            brand={
              <AppShell.Brand icon={<Icon as={BookOpenText} boxSize="6" color="brand.fg" />} href={BASE}>
                <HStack gap="2">
                  <span>Panduan Justmart</span>
                  <Badge colorPalette="brand" variant="subtle" data-testid="variant-badge">
                    {variantLabel}
                  </Badge>
                </HStack>
              </AppShell.Brand>
            }
            search={<AppShell.Search value={query} onValueChange={({ value }) => setQuery(value)} placeholder="Cari di panduan" />}
          />
          <AppShell.Sidebar>
            <Stack gap="1.5" fontSize="xs" color="ink.muted" px="3">
              <Link href="/" color="ink.muted" data-testid="back-to-app">
                <Icon as={ClipboardList} boxSize="3" />
                Kembali ke aplikasi
              </Link>
              <Text>Panduan untuk {variantLabel.toLowerCase()}</Text>
            </Stack>
          </AppShell.Sidebar>
          <AppShell.Main>
            <AppShell.Page width="72rem" pb="10" title={searching ? "Pencarian" : page?.title}>
              <Flex gap="10" align="flex-start">
                <Box flex="1" minW="0" ref={article} as="article" data-page={page?.slug}>
                  {searching ? (
                    <SearchResults query={query} go={go} />
                  ) : Page ? (
                    <Suspense fallback={<Loading />}>
                      <Page key={slug} components={mdxComponents} />
                      <Rendered onHeadings={onHeadings} />
                      <PrevNext index={index} />
                    </Suspense>
                  ) : (
                    <EmptyState.Root>
                      <EmptyState.Indicator />
                      <EmptyState.Title>Halaman tidak ditemukan</EmptyState.Title>
                      <EmptyState.Description>Halaman ini tidak ada di panduan {variantLabel.toLowerCase()}.</EmptyState.Description>
                      <EmptyState.Actions>
                        <Button asChild colorPalette="brand" size="sm">
                          <a href={BASE}>Ke halaman pertama</a>
                        </Button>
                      </EmptyState.Actions>
                    </EmptyState.Root>
                  )}
                </Box>
                {!searching && Page && <Toc items={toc} />}
              </Flex>
            </AppShell.Page>
          </AppShell.Main>
          <AppShell.BottomBar />
        </AppShell.Root>
      </Box>
    </VariantContext>
  );
}
