import {
  Layers,
  LayoutTemplate,
  ListFilter,
  MessageSquare,
  SlidersHorizontal,
  Table2,
  TextCursorInput,
} from "lucide-react";
import type { ComponentType } from "react";

import * as demo from "./demos";

// Registry for the dev-only component gallery (/components).
//
// This is the curated list of SHARED components — the app's style vocabulary.
// A component belongs here when it is meant to be reused across pages; a
// page-local piece of JSX does not. When you add a shared component to
// src/components/, add an entry here in the same change so the gallery stays
// the source of truth for "what already exists" (and nobody hand-rolls a
// second MoneyInput).
//
// Grouping is by CONTEXT (what you reach for it during), not by file name —
// that's what makes the left rail scannable.

export type PropDoc = {
  name: string;
  type: string;
  required?: boolean;
  /** Developer-facing note. Not user copy, so it stays in English (like a code comment). */
  desc: string;
};

export type ComponentEntry = {
  /** URL fragment + scroll anchor. Kebab-case. */
  id: string;
  /** The component's exported name (a code identifier — never translated). */
  name: string;
  /** Repo-relative source path, shown as the import hint. */
  file: string;
  /** One-line "reach for this when…". */
  summary: string;
  props: PropDoc[];
  /** Copy-pasteable call site. */
  usage: string;
  /** Optional gotcha / hard-rule reminder. */
  notes?: string;
  Demo: ComponentType;
};

export type ComponentGroup = {
  id: string;
  /** i18n key under `dev.components.groups`. */
  labelKey: string;
  /** A lucide icon (same `typeof <Icon>` shape the Sidebar uses). */
  icon: typeof Layers;
  entries: ComponentEntry[];
};

export const GROUPS: ComponentGroup[] = [
  {
    id: "layout",
    labelKey: "layout",
    icon: LayoutTemplate,
    entries: [
      {
        id: "page-header",
        name: "PageHeader",
        file: "src/components/PageHeader.tsx",
        summary: "Every page starts with this: title, optional badge + description, right-aligned actions.",
        props: [
          { name: "title", type: "string", required: true, desc: "Page title (already localized)." },
          { name: "titleBadge", type: "ReactNode", desc: "Inline slot right after the title — put a status Badge (active/archived) here, not in the page body." },
          { name: "description", type: "string", desc: "Muted sub-line under the title." },
          { name: "actions", type: "ReactNode", desc: "Right-aligned action buttons." },
        ],
        usage: `<PageHeader
  title={t("inventory.tabs.batches")}
  actions={<Button colorPalette="blue">{t("common.add")}</Button>}
/>`,
        notes: "No `breadcrumbs` prop — the trail lives once in the TopBar (<Breadcrumbs/>) and is derived from the URL. A detail page contributes only its entity name, via useCrumbLabel().",
        Demo: demo.PageHeaderDemo,
      },
      {
        id: "breadcrumbs",
        name: "Breadcrumbs",
        file: "src/components/Breadcrumbs.tsx",
        summary: "The app-wide \"you are here\" trail. Mounted once in the TopBar — never rendered by a page.",
        props: [
          { name: "—", type: "no props", desc: "The trail comes from the URL via the registry in src/lib/breadcrumbs.ts." },
        ],
        usage: `// A new route gets a crumb by adding one entry to ROUTES in lib/breadcrumbs.ts:
{ path: "/inventory/batches", labelKey: "inventory.tabs.batches", parent: "@inventory" }

// A detail page supplies its own leaf label:
useCrumbLabel(productQ.data?.name)`,
        notes: "Ancestors mirror the sidebar, so a \"@\"-prefixed entry (e.g. @inventory) is a nav group with no page of its own and renders unlinked. A dynamic leaf is omitted until the page registers a name — never a raw UUID. Narrow viewports collapse to the current crumb.",
        Demo: demo.BreadcrumbsDemo,
      },
      {
        id: "route-tabs",
        name: "RouteTabs",
        file: "src/components/RouteTabs.tsx",
        summary: "URL-driven tabs — one route per tab: a strip above an <Outlet/>, a rail beside it, or a picker on a phone.",
        props: [
          { name: "items", type: "{ value: string; label: string; to: string }[]", required: true, desc: "Tabs; active one is the longest `to` prefix of the current path." },
          { name: "orientation", type: '"horizontal" | "vertical"', desc: 'Default "horizontal" (strip). "vertical" renders a left rail — lay the <Outlet/> out beside it; resolve with useTabsOrientation().' },
        ],
        usage: `<RouteTabs items={[
  { value: "all", to: "/purchasing/all", label: t("purchasing.statusTabs.all") },
  { value: "draft", to: "/purchasing/draft", label: t("purchasing.states.draft") },
]} />
<Outlet />

// Vertical rail (see routes/Settings.tsx) — degrades to a strip below \`md\`:
const orientation = useTabsOrientation();
<Flex direction={orientation === "vertical" ? "row" : "column"} gap={6}>
  <RouteTabs items={tabs} orientation={orientation} />
  <Box flex="1" minW={0}><Outlet /></Box>
</Flex>`,
        notes: "Tabs are buttons, not anchors (an <a href> beat NavLink's SPA handler and full-reloaded the page). For tabs that share one route, use Chakra Tabs.Root directly. Triggers never shrink — a horizontal strip scrolls rather than overlapping its labels. Never hard-code orientation=\"vertical\": `useTabsOrientation()` (lib/tabs.ts) degrades it to a strip on a viewport too narrow for a rail. Below `md` it is neither strip nor rail but an <EnumSelect> of the same items, decided internally by `useTabsAsSelect()` — a phone fits ~3 triggers, and a scrolling strip hid the rest WITHOUT scrolling the active one into view, so /settings/backups showed no selected tab at all. Nothing to pass: the switch is the component's, so every caller (and every future tabbed route) gets it.",
        Demo: demo.RouteTabsDemo,
      },
      {
        id: "back-button",
        name: "BackButton",
        file: "src/components/BackButton.tsx",
        summary: "Detail-page back nav. HARD RULE: every :id page renders one.",
        props: [
          { name: "to", type: "string", desc: "Parent list path. Omit to fall back to history (navigate(-1))." },
          { name: "label", type: "string", desc: "Overrides the default t(\"common.back\")." },
        ],
        usage: `<BackButton to="/products" />`,
        Demo: demo.BackButtonDemo,
      },
      {
        id: "dashboard-tile",
        name: "DashboardTile",
        file: "src/components/DashboardTile.tsx",
        summary: "KPI tile for the role-keyed Dashboard sections; clickable when `to` is set. Chakra Stat under the hood.",
        props: [
          { name: "label", type: "string", required: true, desc: "Metric name." },
          { name: "value", type: "string", required: true, desc: "Pre-formatted value (money via formatMoney)." },
          { name: "hint", type: "string", desc: "Small line under the value." },
          { name: "to", type: "string", desc: "Makes the whole tile a router link." },
          { name: "tone", type: '"default" | "warning" | "danger"', desc: "Colors border + value for alert states." },
        ],
        usage: `<DashboardTile
  label={t("dashboard.lowStock")}
  value={String(count)}
  tone={count > 0 ? "warning" : "default"}
  to="/products"
/>`,
        Demo: demo.DashboardTileDemo,
      },
      {
        id: "summary-tile",
        name: "SummaryTile",
        file: "src/components/SummaryTile.tsx",
        summary: "Flat tile for a list page's summary bar — the server-side aggregate over ALL filtered rows, above the table. Chakra Stat under the hood.",
        props: [
          { name: "label", type: "string", required: true, desc: "Metric name." },
          { name: "value", type: "string", required: true, desc: "Pre-formatted value (money via formatMoney)." },
          { name: "tone", type: "\"default\" | \"danger\"", desc: "\"danger\" paints the value (not the card) red \u2014 a Keuangan balance below zero." },
          { name: "caption", type: "string", desc: "Muted line under the value saying what the figure is OF (the analytics headline: the metric, the day a position stands on). Never a second figure." },
        ],
        usage: `<SimpleGrid columns={{ base: 1, sm: 2, lg: 4 }} gap={3}>
  <SummaryTile
    label={t("inventory.products.summary.ready")}
    value={formatCount(summary?.readyStock ?? 0n)}
  />
  <SummaryTile
    label={t("inventory.products.summary.readyValue")}
    value={formatMoney(summary?.readyValuation ?? 0n)}
  />
</SimpleGrid>`,
        notes:
          "One figure per tile — a count and its valuation are two cells, not a value with a subtitle. Feed it a dedicated summary RPC that honors the SAME filters as the list (GetProductsSummary / GetSalesSummary) — never a client-side sum of the page, which would change meaning as the user pages. The value is printed whole on ONE line (minus sign and currency included) and its font shrinks to fit a narrow tile, never below the label's 12px (lib/fitFontSize.ts) — a billion rupiah two tiles a row on a phone. Never cut, never compacted to \"Rp 14,5 M\"; only a figure too wide even at 12px puts its currency on a line of its own. The value's title is the whole figure. Use <DashboardTile> instead for a landing-page card (bigger, clickable, tone-colored).",
        Demo: demo.SummaryTileDemo,
      },
    ],
  },
  {
    id: "forms",
    labelKey: "forms",
    icon: TextCursorInput,
    entries: [
      {
        id: "form-field",
        name: "FormField",
        file: "src/components/FormField.tsx",
        summary: "The only way we render a form input: RHF Controller + Chakra Field + translated error text.",
        props: [
          { name: "control", type: "Control<TForm>", required: true, desc: "From useForm()." },
          { name: "name", type: "FieldPath<TForm>", required: true, desc: "Schema field name." },
          { name: "label", type: "string", required: true, desc: "Localized label." },
          { name: "required", type: "boolean", desc: "Renders the required indicator." },
          { name: "type", type: 'HTML input type', desc: '"date" swaps in the shared DatePicker (not native chrome).' },
          { name: "money", type: "boolean", desc: "Renders MoneyInput (emits a raw digit string)." },
          { name: "number", type: "boolean", desc: "Renders NumberInput (digits only)." },
          { name: "expiry", type: "boolean | { isDefault?, blockExpired? }", desc: "Renders ExpiryInput (pack-style expiry; emits YYYY-MM-DD or \"\")." },
          { name: "passwordToggle", type: "boolean", desc: "Eye show/hide, with type=\"password\"." },
          { name: "disabled", type: "boolean", desc: "Read-only immutable field (still in the schema)." },
          { name: "helperText", type: "string", desc: "Shown until an error replaces it." },
        ],
        usage: `const Schema = z.object({ name: z.string().min(1), price: z.coerce.bigint() });
const form = useForm<z.infer<typeof Schema>>({ resolver: zodResolver(Schema) });

<FormField control={form.control} name="name" label={t("products.name")} required />
<FormField control={form.control} name="price" label={t("products.price")} money />`,
        notes: "Schemas declare PLAIN rules with no inline messages — the global Zod error map translates them. Never hand-roll useState + red <Text> validation.",
        Demo: demo.FormFieldDemo,
      },
      {
        id: "money-input",
        name: "MoneyInput",
        file: "src/components/MoneyInput.tsx",
        summary: "Integer-money input: locale thousands grouping in, raw digit string out.",
        props: [
          { name: "value", type: "number | bigint | string | null", required: true, desc: "Minor units. 0 renders empty (placeholder)." },
          { name: "onChange", type: "(raw: string) => void", required: true, desc: 'Unformatted digits; "" for empty/zero.' },
          { name: "size / width / disabled / autoFocus / onBlur", type: "—", desc: "Passed through to Chakra Input." },
        ],
        usage: `<MoneyInput value={price} onChange={(raw) => setPrice(Number(raw || 0))} />`,
        notes: "In a form, pass `money` to FormField instead of mounting this directly. Never use <Input type=\"number\"> for money.",
        Demo: demo.MoneyInputDemo,
      },
      {
        id: "number-input",
        name: "NumberInput",
        file: "src/components/NumberInput.tsx",
        summary: "Digits-only quantity input; same emit contract as MoneyInput, no grouping.",
        props: [
          { name: "value", type: "number | bigint | string | null", required: true, desc: "Leading zeros stripped; 0 renders empty." },
          { name: "onChange", type: "(raw: string) => void", required: true, desc: 'Digit string, "" for empty/zero.' },
          { name: "max", type: "number", desc: "Clamps the emitted value (typed overflow snaps to max)." },
        ],
        usage: `<NumberInput value={qty} onChange={(raw) => setQty(Number(raw || 0))} max={stock} />`,
        Demo: demo.NumberInputDemo,
      },
      {
        id: "date-picker",
        name: "DatePicker",
        file: "src/components/DatePicker.tsx",
        summary: "Calendar popover (day/month/year views) replacing native <input type=\"date\">.",
        props: [
          { name: "value", type: "string | null", required: true, desc: "YYYY-MM-DD, or \"\" for empty." },
          { name: "onChange", type: "(value: string) => void", required: true, desc: 'YYYY-MM-DD out, "" when cleared.' },
          { name: "min / max", type: "string", desc: "YYYY-MM-DD bounds." },
          { name: "clearable", type: "boolean", desc: "Inline × button. Default true." },
        ],
        usage: `<DatePickerField value={expiry} onChange={setExpiry} min={today} />`,
        notes: "Popover is portalled, so it works inside EntityDrawer / Dialog. Derives the ISO date from the DateValue, not the locale-formatted string.",
        Demo: demo.DatePickerDemo,
      },
      {
        id: "expiry-input",
        name: "ExpiryInput",
        file: "src/components/ExpiryInput.tsx",
        summary: "Expiry typed as the pack prints it: 0327 = end of Mar 2027, 050327 = 5 Mar 2027. Says what it will save.",
        props: [
          { name: "value", type: "string", required: true, desc: 'YYYY-MM-DD, or "" for empty.' },
          { name: "onChange", type: "(value: string) => void", required: true, desc: 'YYYY-MM-DD once the text reads as a date; "" while empty or incomplete.' },
          { name: "isDefault", type: "boolean", desc: "The value is the product's pre-filled default — the readout says so." },
          { name: "blockExpired", type: "boolean", desc: "A past date is an error (pharmacy), not just a warning." },
          { name: "onEnter", type: "() => void", desc: "Enter pressed — e.g. jump to the next line's expiry." },
          { name: "inputRef / size / width / disabled / aria-label", type: "—", desc: "Passed through to the input." },
        ],
        usage: `<ExpiryInput value={expiry} onChange={setExpiry} isDefault={!touched} blockExpired={isPharmacy} />`,
        notes:
          "Day-first in every language: it follows the Indonesian pack, not the screen. Month-only means the LAST day of that month. Rules live in lib/expiry.ts (parseExpiryInput, defaultExpiry) — reuse those, never re-parse. In a form, pass `expiry` to FormField. Use DatePicker for any other date.",
        Demo: demo.ExpiryInputDemo,
      },
      {
        id: "discount-field",
        name: "DiscountField",
        file: "src/components/DiscountField.tsx",
        summary: "Rp/% toggle + value input — the shared discount affordance (POS lines, cart, purchasing).",
        props: [
          { name: "type", type: '"FIXED" | "PERCENT"', required: true, desc: "Which input renders." },
          { name: "value", type: "number", required: true, desc: "HUMAN units: minor units for FIXED, plain percent for PERCENT." },
          { name: "onChange", type: "(type, value) => void", required: true, desc: "Switching type resets the value to 0." },
        ],
        usage: `<DiscountField type={type} value={value} onChange={(t, v) => setDiscount(t, v)} />`,
        notes: "Callers convert PERCENT to basis points (×100) before sending it to the backend.",
        Demo: demo.DiscountFieldDemo,
      },
    ],
  },
  {
    id: "selects",
    labelKey: "selects",
    icon: ListFilter,
    entries: [
      {
        id: "enum-select",
        name: "EnumSelect",
        file: "src/components/EnumSelect.tsx",
        summary: "Chakra Select wrapper for short fixed enums (status, role, payment source, page size).",
        props: [
          { name: "value / onChange", type: "string | null / (v: string) => void", required: true, desc: "Single-select by design." },
          { name: "items", type: "readonly T[]", required: true, desc: "≤ ~20 static options." },
          { name: "itemToString / itemToValue", type: "(item: T) => string", required: true, desc: "Label + value projections." },
          { name: "placeholder / disabled / size / width", type: "—", desc: "Same API as SearchableSelect." },
          { name: "ariaLabel", type: "string", desc: "Accessible name for a select that stands ALONE. Ark always writes an aria-labelledby pointing at a Select.Label this wrapper never renders, so without it a standalone select has NO name and reads as a bare \"combobox\". Omit inside a <Field.Root> — its Field.Label already names it. Translate it." },
        ],
        usage: `<EnumSelect
  value={status}
  onChange={setStatus}
  items={STATUS_OPTIONS}
  itemToString={(o) => o.label}
  itemToValue={(o) => o.value}
/>`,
        notes: "NativeSelect is banned — OS chrome clashes with the Chakra UI.",
        Demo: demo.EnumSelectDemo,
      },
      {
        id: "searchable-select",
        name: "SearchableSelect",
        file: "src/components/SearchableSelect.tsx",
        summary: "Combobox wrapper with type-to-filter. Two modes: async loadOptions (dynamic data) or sync items.",
        props: [
          { name: "value / onChange", type: "string | null / (v: string) => void", required: true, desc: "Selected id." },
          { name: "loadOptions", type: "(query: string) => Promise<readonly T[]>", desc: "Async mode: debounced 250ms + stale-result guard. REQUIRED for dynamic domains." },
          { name: "items", type: "readonly T[]", desc: "Sync mode: ≤20 static options only." },
          { name: "itemToString / itemToValue", type: "(item: T) => string", required: true, desc: "Label + value projections." },
          { name: "selectedLabel", type: "string", desc: "Trigger label before the first search resolves (edit drawers)." },
          { name: "ariaLabel", type: "string", desc: "Accessible name when the picker stands alone (not inside a Field.Root)." },
          { name: "onSelectItem", type: "(item: T | undefined) => void", desc: "Hands back the full picked object alongside onChange." },
          { name: "renderItem", type: "(item: T) => ReactElement", desc: "Custom dropdown-row content when one line of text can't tell options apart — e.g. CashierFilterSelect renders the Users-table identity cell (avatar + name over a muted line) with the role on that line. Must return ONE element — mounted via <Combobox.ItemText asChild>. Affects the open list only; itemToString still drives the trigger." },
          { name: "emptyText / loadingText", type: "string", desc: "Override the (already translated) common.noResults / common.loading defaults." },
          { name: "startElement", type: "ReactNode", desc: "Leading glyph inside the control, left of the text (see SupplierSelect). Decorative — pointer-events:none so clicking it still opens the popover, and aria-hidden. Adds ps={8} to the input." },
        ],
        usage: `<SearchableSelect
  value={productId}
  onChange={setProductId}
  loadOptions={searchProducts}
  itemToString={(p) => p.name}
  itemToValue={(p) => p.id}
  selectedLabel={record?.productName}
/>

// Rich rows — avatar + name + role badge:
<SearchableSelect<UserRef>
  value={cashierId || null}
  onChange={setCashierId}
  loadOptions={searchSellingUsers}
  itemToString={(u) => displayName(u)}
  itemToValue={(u) => u.id}
  renderItem={(u) => <CashierOption user={u} />}
/>`,
        notes: "HARD RULE: options from a queryable domain (products, customers, suppliers, batches…) must come from a Search<Domain> RPC via loadOptions — never a full-list preload. renderItem returns a single element because it is mounted with asChild — returning a fragment or two siblings throws. A stub row (pre-set value not yet loaded) has no original item and falls back to the plain label.",
        Demo: demo.SearchableSelectDemo,
      },
      {
        id: "supplier-select",
        name: "SupplierSelect",
        file: "src/components/SupplierSelect.tsx",
        summary: "Supplier picker: SearchableSelect pre-wired to searchSuppliers, with a Building2 glyph and two-line rows.",
        props: [
          { name: "value", type: "string", required: true, desc: "Supplier id (\"\" = none)." },
          { name: "onChange", type: "(id: string) => void", desc: "Omit for a read-only display (pair with disabled)." },
          { name: "onSelectItem", type: "(s: Supplier | undefined) => void", desc: "Hands back the full picked supplier." },
          { name: "selectedLabel", type: "string", desc: "Escape hatch — skips the internal resolve when the caller already has the supplier loaded." },
          { name: "ariaLabel", type: "string", desc: "Accessible name when the picker stands alone (not inside a Field.Root)." },
          { name: "placeholder / disabled / size / width", type: "—", desc: "Passed through. Placeholder defaults to common.selectSupplier." },
        ],
        usage: `<SupplierSelect size="sm" value={supplierId} onChange={setSupplierId} />

// Locked / read-only (edit drawer):
<SupplierSelect value={agreement.supplierId} disabled />

// Table cell — code-first, so a Supplier column scans down cleanly:
{supplierLabel(supplierRefs.get(po.supplierId)) ?? "—"}`,
        notes: "It resolves its OWN trigger label via useSupplierRefs on the single selected id, so a pre-set value (edit drawer, filter restored from a URL, ?supplier= lock) never flashes a raw UUID — every call site used to hand-roll that same IIFE. Don't re-add the filter id to a page's useSupplierRefs memo; that list is for table cells now. TWO label formats, deliberately: the picker (rows + trigger) leads with the NAME — a trigger is read on its own, right after clicking a row whose name led — while the exported supplierLabel() keeps CODE · Name for TABLE CELLS, where a column is scanned straight down and the fixed-width code is what makes that scan work. Import supplierLabel for cells; never re-inline either template. Rows are a Building2 glyph (the sidebar's own supplier icon, in a 32px slot matching UserAvatar size=\"sm\") + name over a muted code; the same glyph sits in the control via startElement, so the field reads as \"a supplier goes here\" empty and as the picked supplier once set.",
        Demo: demo.SupplierSelectDemo,
      },
      {
        id: "manufacturer-select",
        name: "ManufacturerSelect",
        file: "src/components/ManufacturerSelect.tsx",
        summary: "Pabrik (manufacturer) picker: SearchableSelect pre-wired to searchManufacturers, with a Factory glyph and two-line rows.",
        props: [
          { name: "value", type: "string", required: true, desc: "Manufacturer id (\"\" = none)." },
          { name: "onChange", type: "(id: string) => void", desc: "Omit for a read-only display (pair with disabled)." },
          { name: "onSelectItem", type: "(m: Manufacturer | undefined) => void", desc: "Hands back the full picked manufacturer." },
          { name: "selectedLabel", type: "string", desc: "Escape hatch \u2014 skips the internal resolve when the caller already has it loaded." },
          { name: "placeholder / disabled / size / width", type: "\u2014", desc: "Passed through. Placeholder defaults to common.selectManufacturer." },
        ],
        usage: `<ManufacturerSelect size="sm" value={manufacturerId} onChange={setManufacturerId} />

// Table cell / detail row \u2014 code-first, so a Pabrik column scans down cleanly:
{manufacturerLabel(manufacturerRefs.get(product.manufacturerId)) ?? "\u2014"}`,
        notes: "The twin of <SupplierSelect>, and the distinction is the whole point: a PABRIK made the goods, a PEMASOK sold them to this shop \u2014 one product legitimately has both, so the two fields sit together on the product form and are told apart by their glyph (Factory vs Building2). Same two-label rule: the picker leads with the NAME, while the exported manufacturerLabel() keeps CODE \u00b7 Name for TABLE CELLS. It resolves its own trigger label via useManufacturerRefs on the single selected id, so an edit form never flashes a raw UUID; an unset field issues no request at all. NOTE: unlike SupplierSelect its Storybook stories are MSW-MOCKED rather than needs-backend — the fake mirrors the server's own predicate (active-only, name/code match), so the picker is populated whether or not a dev server is running.",
        Demo: demo.ManufacturerSelectDemo,
      },
      {
        id: "account-select",
        name: "AccountSelect",
        file: "src/components/AccountSelect.tsx",
        summary: "Keuangan account picker: SearchableSelect pre-wired to SearchAccounts (active accounts only), rows with the type glyph and the current balance.",
        props: [
          { name: "value", type: "string", required: true, desc: "Account id (\"\" = none; the built-in × clears to \"\")." },
          { name: "onChange", type: "(id: string) => void", desc: "Omit for a read-only display (pair with disabled)." },
          { name: "onSelectItem", type: "(a: FinancialAccount | undefined) => void", desc: "Hands back the full picked account (balance included)." },
          { name: "excludeId", type: "string", desc: "An account never to offer \u2014 the source of a transfer." },
          { name: "selectedLabel", type: "string", desc: "Escape hatch \u2014 skips the internal resolve when the caller already has the account." },
          { name: "ariaLabel", type: "string", desc: "Accessible name when the picker stands alone (not inside a Field.Root)." },
          { name: "placeholder / disabled / size / width", type: "\u2014", desc: "Passed through. Placeholder defaults to finance.select.placeholder." },
        ],
        usage: `// Inside a form (RHF Controller + Field.Root names it):
<AccountSelect value={field.value} onChange={field.onChange} excludeId={account.id} />

// Standalone filter — give it a name:
<AccountSelect size="sm" value={accountId} onChange={setAccountId}
  placeholder={t("finance.report.allAccounts")} ariaLabel={t("finance.report.accountFilter")} />`,
        notes: "Async mode only (HARD RULE: accounts grow with the shop) \u2014 SearchAccounts returns ACTIVE accounts, so an archived account is never offered as a target, while a pre-set archived value still resolves its name (ResolveAccounts includes archived rows). It resolves its own trigger label via useAccountRefs on the single selected id, so a saved value never flashes a raw UUID and an unset field costs no request. The clear (\u00d7) emitting \"\" is load-bearing: it is how a warehouse's takings account is unset and how the restock payment dialog goes back to \"paid outside the accounts\". Also exports AccountTypeIcon (Banknote / Landmark / Smartphone), the one type glyph every Keuangan surface uses. Storybook stories are MSW-mocked over the finance fixtures, like ManufacturerSelect.",
        Demo: demo.AccountSelectDemo,
      },
      {
        id: "warehouse-select",
        name: "WarehouseSelect",
        file: "src/components/WarehouseSelect.tsx",
        summary: "Warehouse picker as a button → searchable modal. Used by TopBar, POS header, Transfers.",
        props: [
          { name: "value / onChange", type: "string / (id: string) => void", required: true, desc: "Warehouse id." },
          { name: "warehouses", type: "readonly Warehouse[]", desc: "Static mode: filtered in-memory." },
          { name: "loadOptions", type: "(query: string) => Promise<Warehouse[]>", desc: "Async mode (TopBar): debounced server search." },
          { name: "excludeId", type: "string", desc: "Hides one option (Transfer \"To\" hides the chosen \"From\")." },
          { name: "selectedLabel", type: "string", desc: "Chip label when the picked row isn't in the loaded list." },
        ],
        usage: `<WarehouseSelect warehouses={warehousesQ.rows} value={fromId} onChange={setFromId} />`,
        Demo: demo.WarehouseSelectDemo,
      },
      {
        id: "batch-select",
        name: "BatchSelect",
        file: "src/components/BatchSelect.tsx",
        summary: "Batch/lot picker as a button → searchable modal (mirrors WarehouseSelect). Rows are a product thumbnail + product name over batch no · expiry · available qty; the trigger previews the picked lot.",
        props: [
          { name: "value / onChange", type: "string / (id: string) => void", desc: "Batch id (\"\" = none)." },
          { name: "onSelectItem", type: "(batch: Batch) => void", desc: "Hands back the full picked batch — product name + available qty without a second lookup." },
          { name: "warehouseId", type: "string", desc: "Scopes availability AND the in-stock filter to one warehouse (e.g. a transfer source). Empty = the caller's active warehouse." },
          { name: "onlyInStock", type: "boolean", desc: "Default TRUE — note searchBatches defaults it to false. See the notes." },
          { name: "productId", type: "string", desc: "Scopes results to one product's lots (the stocktake add-batch dialog pairs this with its own product filter)." },
          { name: "clearable", type: "boolean", desc: "Inline × that emits \"\". Default false — a required line field must not offer \"none\"; a filter must." },
          { name: "excludeIds", type: "readonly string[]", desc: "Hides already-picked lots (the selected value is never hidden)." },
          { name: "selectedLabel", type: "string", desc: "Trigger label when the picked lot isn't in the currently-loaded list." },
          { name: "placeholder / disabled / size / width", type: "—", desc: "Passed through. Placeholder defaults to transfers.pickBatch." },
        ],
        usage: `<BatchSelect
  warehouseId={from}
  value=""
  onSelectItem={appendLine}
  onlyInStock
  excludeIds={lines.map((l) => l.batchId)}
  disabled={!from}
  placeholder={t("transfers.addBatch")}
/>

// Ledger surfaces must see depleted lots too — their history is the point:
<BatchSelect value={batchId} onChange={setBatchId} onlyInStock={false} />`,
        notes: "Rows are deliberately two-line (a 32px product thumbnail, then product name on top and batch no · expiry · available qty below) so staff never has to memorize a batch number — that's the whole reason to reach for this over a bare <SearchableSelect loadOptions={searchBatches}>. The thumbnail rides on Batch.product_image_updated_at, enriched by the SAME SearchBatches join that fills product_name, so a row costs no extra round trip and a product with no picture (version 0) costs no request at all. Once picked, the trigger previews that lot's thumbnail in place of the Boxes glyph; the picked row is held in local state because close() clears the loaded list, and re-deriving the trigger from that list is what used to blank the label out on close. TWO gotchas. (1) onlyInStock defaults TRUE here while searchBatches defaults it FALSE, so a call site converted from the raw select silently loses depleted lots unless it passes onlyInStock={false} — wrong for a ledger filter (a spent batch still has movements) and for a positive ADJUSTMENT (that's how you correct an empty batch upward). (2) There is NO clear affordance, unlike SearchableSelect's Combobox.ClearTrigger — so it fits a required line field (Transfers), not a filter you need to reset to \"all\".",
        Demo: demo.BatchSelectDemo,
      },
    ],
  },
  {
    id: "overlays",
    labelKey: "overlays",
    icon: Layers,
    entries: [
      {
        id: "entity-drawer",
        name: "EntityDrawer",
        file: "src/components/EntityDrawer.tsx",
        summary: "Slide-over from the right — the default create/edit surface.",
        props: [
          { name: "open / onClose", type: "boolean / () => void", required: true, desc: "Controlled; closing on backdrop/Esc routes through onClose." },
          { name: "title", type: "string", required: true, desc: "Header heading." },
          { name: "children", type: "ReactNode", required: true, desc: "Body (auto-stacked, gap 4)." },
          { name: "footer", type: "ReactNode", desc: "Sticky footer — put Cancel/Save here." },
          { name: "size", type: '"sm" | "md" | "lg" | "xl"', desc: "Default md." },
        ],
        usage: `<EntityDrawer open={open} onClose={close} title={t("customers.add")} footer={<Actions />}>
  <FormField … />
</EntityDrawer>`,
        notes: "Keep it MOUNTED and drive `open` — never `{open && <EntityDrawer/>}` or `if (!open) return null`. Unmounting while open leaves Ark's body lock in place and freezes the page.",
        Demo: demo.EntityDrawerDemo,
      },
      {
        id: "entity-dialog",
        name: "EntityDialog",
        file: "src/components/EntityDialog.tsx",
        summary: "Centered-modal counterpart of EntityDrawer — identical prop API (used by the product form).",
        props: [
          { name: "open / onClose / title / children / footer / size", type: "—", required: true, desc: "Same as EntityDrawer, so callers can swap one for the other." },
        ],
        usage: `<EntityDialog open={open} onClose={close} title={t("products.edit")} footer={<Actions />}>
  <FormField … />
</EntityDialog>`,
        Demo: demo.EntityDialogDemo,
      },
      {
        id: "confirm-dialog",
        name: "ConfirmDialog",
        file: "src/components/ConfirmDialog.tsx",
        summary: "The only confirmation affordance — archive, void, delete, set-default.",
        props: [
          { name: "open", type: "boolean", required: true, desc: "Drive from a `pending` state (open={pending != null})." },
          { name: "title / confirmLabel", type: "string", required: true, desc: "Localized copy." },
          { name: "body", type: "ReactNode", desc: "String renders as muted text." },
          { name: "confirmColorPalette", type: "string", desc: 'Default "red" (destructive).' },
          { name: "loading", type: "boolean", desc: "Spinner on the confirm button while the mutation runs." },
          { name: "onConfirm / onCancel", type: "() => void", required: true, desc: "Cancel also fires on backdrop / Esc / ×." },
        ],
        usage: `<ConfirmDialog
  open={pending != null}
  title={t("suppliers.archiveTitle")}
  confirmLabel={t("common.archive")}
  loading={archive.isPending}
  onConfirm={() => archive.mutate(pending!)}
  onCancel={() => setPending(null)}
/>`,
        notes: "HARD RULE: never window.confirm / alert / prompt.",
        Demo: demo.ConfirmDialogDemo,
      },
      {
        id: "product-picker-dialog",
        name: "ProductPickerDialog",
        file: "src/components/ProductPickerDialog.tsx",
        summary:
          "Multi-select product picker — searchable, server-paginated modal. For building a LIST of products (restock lines); <SearchableSelect loadOptions={searchProducts}> stays the single-value tool.",
        props: [
          { name: "open / onClose", type: "boolean / () => void", required: true, desc: "Controlled. onClose fires on Cancel / Esc / backdrop and does NOT commit." },
          { name: "selectedIds", type: "readonly string[]", required: true, desc: "Read at open time — the dialog opens pre-checked with these. Re-renders mid-edit do not clobber the draft." },
          { name: "onConfirm", type: "(ids: string[], byId: Map<string, Product>) => void", required: true, desc: "The full checked set + every Product loaded this session (so a newly-checked id always resolves to its Product, incl. `units`)." },
          { name: "title", type: "string", desc: "Defaults to t(\"productPicker.title\")." },
        ],
        usage: `<ProductPickerDialog
  open={pickerOpen}
  onClose={() => setPickerOpen(false)}
  selectedIds={lines.map((l) => l.productId)}
  onConfirm={applyPicked}
/>`,
        notes:
          "The check set IS the caller's list: reconcile on confirm (new ids → rows, dropped ids → removed, kept ids keep their edits). Stays mounted while closed (body-lock rule) but idle — the query is `enabled: open`. Its gallery demo is the one that performs a real request; server-paginated search can't be shown with fixtures.",
        Demo: demo.ProductPickerDialogDemo,
      },
    ],
  },
  {
    id: "data",
    labelKey: "data",
    icon: Table2,
    entries: [
      {
        id: "table-scroll",
        name: "TableScroll",
        file: "src/components/TableScroll.tsx",
        summary:
          "Bounded scroll box for a data table — caps its height, keeps the header stuck, and stops a wide table pushing the page.",
        props: [
          { name: "children", type: "ReactNode", required: true, desc: "The <Table.Root>. Give it `stickyHeader`." },
          { name: "maxH", type: "string", desc: "Viewport cap. Default TABLE_MAX_H (list page); use TABLE_MAX_H_NESTED inside a card/tab." },
          { name: "framed", type: "boolean", desc: "Default true: draws the border + surface. Pass false when already inside a Card." },
        ],
        usage: `<TableScroll>
  <Table.Root size="sm" stickyHeader>
    <Table.Header>…</Table.Header>
    <Table.Body>…</Table.Body>
  </Table.Root>
</TableScroll>
<Pagination … />`,
        notes:
          "Wraps Chakra's Table.ScrollArea (overflow:auto + max-width:100%), so the table scrolls on BOTH axes inside its own box and can never widen the page. Move bg/borderWidth/borderRadius OFF Table.Root or you get a double border. The header background is applied here — Chakra's default `line` variant gives headers none, and a transparent sticky header lets rows scroll through it.",
        Demo: demo.TableScrollDemo,
      },
      {
        id: "pagination",
        name: "Pagination",
        file: "src/components/Pagination.tsx",
        summary: "\"Showing X–Y of N\" + Prev/Next + page size on md+; \"Load more\" on a phone. Render under every server-paginated table.",
        props: [
          { name: "page", type: "number", required: true, desc: "0-based." },
          { name: "pageSize", type: "number", required: true, desc: "Rows per page." },
          { name: "total", type: "number", desc: "Unfiltered-by-page count from the List RPC. Omit it for a list with no total (hasNext mode)." },
          { name: "hasNext / rowCount", type: "boolean / number", desc: "No-total mode (the analytics report): whether another page follows, and how many rows this page holds. Renders \"Showing 26–50\" with no \"of N\"." },
          { name: "maxPageSize", type: "number", desc: "The server's page ceiling, where Load more stops growing the page. Default ALL_LIMIT; the analytics report passes 200. In no-total mode Load more then steps a page instead." },
          { name: "onPageChange", type: "(page: number) => void", required: true, desc: "From usePageState." },
          { name: "onPageSizeChange", type: "(size: number) => void", desc: "Omit to hide the size picker. Also what phone Load more calls (it grows the size)." },
          { name: "loading", type: "boolean", desc: "Pass the list query's isPlaceholderData — spins Load more while the bigger page arrives." },
        ],
        usage: `const { page, setPage, pageSize, setPageSize } = usePageState(filterKey);
const q = useProductsQuery({ page, pageSize });
…
<Pagination page={page} pageSize={pageSize} total={q.total} loading={q.isPlaceholderData}
  onPageChange={setPage} onPageSizeChange={setPageSize} />`,
        notes: "Every list passes `total` EXCEPT the analytics report, whose search reads limit + 1 and never counts (CLAUDE.md \"Analytics revamp\"): it passes hasNext + rowCount instead, and Next / Load more stay live while hasNext. Pair with usePageState(resetKey) so changing a filter snaps back to page 0. Below md it renders \"Load more\" instead of Prev/Next: offset stays 0 and pageSize grows by LOAD_MORE_STEP (25, capped at ALL_LIMIT), so loaded rows stay and more append. That only works smoothly because the List hook's query sets placeholderData: keepPageData(queryKey) — without it the key change blanks the list behind the page spinner on every tap. keepPageData keeps rows ONLY when the key changed in paging alone; a new filter or parent id still starts empty. The \"Showing\" line is rendered once for both forms (a second copy would double every getByText match); only the controls switch.",
        Demo: demo.PaginationDemo,
      },
      {
        id: "metric-table",
        name: "MetricTable",
        file: "src/components/MetricTable.tsx",
        summary: "Rows × figure columns grouped under their metric: stat-type formatting, click-to-sort headers, one block per row on a phone. The analytics report's table.",
        props: [
          { name: "rows", type: "{ key, label }[]", required: true, desc: "In display order (the server's ranking). Labels already resolved — \"—\" while loading, never a raw id." },
          { name: "groups", type: "MetricTableGroup[]", required: true, desc: "{ id, label, columns: { id, label, kind, sortable? }[] } — one group per metric, kind = the field's stat type." },
          { name: "value", type: "(rowKey, groupId, columnId) => number | undefined", required: true, desc: "A cell's figure. undefined reads \"—\", never 0." },
          { name: "rowHeader", type: "string", required: true, desc: "First column header: what a row is (Day, Product…)." },
          { name: "rowHeaderSortable", type: "boolean", desc: "The rows sort by the row header itself (a period table)." },
          { name: "sort / onSortChange", type: "MetricTableSort | null", desc: "{ column: \"<group>|<column>\" or ROW_HEADER_SORT, dir }. A new column sorts largest first, a second click flips it. Omit onSortChange for a read-only table." },
          { name: "isLoading / emptyText", type: "boolean / string", desc: "Spinner instead of the rows; what an empty table says." },
        ],
        usage: `<MetricTable
  rows={keys.map((key) => ({ key, label: labelOf(key) }))}
  groups={metricGroups(t, defs)}
  value={(key, metricId, field) => cells[metricId]?.[key]?.[field]}
  rowHeader={groupLabel(t, groupBy)}
  rowHeaderSortable={isTimeGroup(groupBy)}
  sort={sort}
  onSortChange={(next) => commit(withChange(state, { sort: toReportSort(next) }))}
  isLoading={report.rowsLoading}
/>`,
        notes: "Generic: it knows nothing of analytics RPCs — the caller passes ordered, named rows and a cell lookup (routes/analytics/ReportTable.tsx is the reference caller). Cells format through lib/analytics/figures.ts by stat type (money/position as Rupiah, counts grouped, ratio as %). Send the sort to the server; sorting a paged list on the client re-orders one page, not the list. Below md the table is replaced by one block per row (rendered AFTER the table in the DOM). The two-row sticky header measures the metric row's height for the field row's offset — don't hardcode it.",
        Demo: demo.MetricTableDemo,
      },
      {
        id: "sortable-column-header",
        name: "SortableColumnHeader",
        file: "src/components/SortableColumnHeader.tsx",
        summary: "Click-to-sort Table.ColumnHeader: label + direction arrow, aria-sort, keyboard reachable.",
        props: [
          { name: "label", type: "string", required: true, desc: "Localized column title." },
          { name: "active", type: "boolean", required: true, desc: "This column is the current sort." },
          { name: "desc", type: "boolean", required: true, desc: "Direction of the active sort; ignored while inactive." },
          { name: "onClick", type: "() => void", required: true, desc: "Fired once per activation (mouse anywhere in the cell, or Enter/Space)." },
          { name: "align", type: '"start" | "end"', desc: 'Default "start". Use "end" over a right-aligned numeric column.' },
        ],
        usage: `const [sort, setSort] = useState<ColumnSort>(null); // null = the list's default order
const sortable = (by: string) => ({
  active: sort?.by === by,
  desc: sort?.by === by && sort.desc,
  onClick: () => setSort((s) => cycleColumnSort(s, by)),
});
const page = usePageState(\`lots:\${sort?.by ?? ""}:\${sort?.desc ?? ""}\`); // re-sort -> page 0
const q = useBatchesQuery({ sortBy: sort?.by, sortDesc: sort?.desc, page: page.page, pageSize: page.pageSize });
…
<Table.Row>
  <SortableColumnHeader label={t("inventory.batches.expiry")} {...sortable("expiry")} />
  <SortableColumnHeader label={t("inventory.batches.qty")} align="end" {...sortable("qty")} />
</Table.Row>`,
        notes:
          "Sort a paginated list on the SERVER (pass the column to its List RPC): sorting the 25 rows on screen re-orders one page, not the list. Put the sort in the usePageState reset key so a re-sort returns to page 0. cycleColumnSort (same module) is the three-step cycle: new column -> ascending -> descending -> null (default order). The label sits in a real <button> so the header is reachable by Tab; its click bubbles to the <th>'s onClick, so the whole cell is the hit area and each activation fires once. The arrow occupies a fixed 12px slot so the label never jumps. MetricTable keeps its own private header (unsorted -> DESC -> ASC cycle).",
        Demo: demo.SortableColumnHeaderDemo,
      },
      {
        id: "chart-card",
        name: "ChartCard",
        file: "src/components/ChartCard.tsx",
        summary: "The frame every chart sits in: title, description, actions slot + loading / empty states.",
        props: [
          { name: "title", type: "string", required: true, desc: "Localized chart title. Names the single series, so no legend is needed." },
          { name: "description", type: "string", desc: "Muted sub-line under the title." },
          { name: "actions", type: "ReactNode", desc: "Right-aligned header slot (a filter, a toggle)." },
          { name: "height", type: "string", desc: 'Plot height. Default "240px".' },
          { name: "isLoading", type: "boolean", desc: "Centered spinner instead of the plot." },
          { name: "isEmpty", type: "boolean", desc: 'Centered t("common.noResults") instead of the plot.' },
        ],
        usage: `<ChartCard title={t("dashboard.trend.last7d")} isLoading={q.isLoading} isEmpty={rows.length === 0}>
  <TrendChart data={rows} xKey="day" money series={[{ dataKey: "revenue", label: t("…") }]} />
</ChartCard>`,
        notes: "Same card vocabulary as DashboardTile (bg.subtle + border + radius lg). Don't hand-roll a Box around a ResponsiveContainer.",
        Demo: demo.ChartCardDemo,
      },
      {
        id: "trend-chart",
        name: "TrendChart",
        file: "src/components/TrendChart.tsx",
        summary: "The app's line/area chart — Chakra-tokened axes, grid, crosshair and tooltip; follows light/dark.",
        props: [
          { name: "data", type: "Record<string, string | number>[]", required: true, desc: "One row per X point." },
          { name: "xKey", type: "string", required: true, desc: "Row key for the X axis (day string / bucket label)." },
          { name: "series", type: "TrendSeries[]", required: true, desc: "{ dataKey, label, colorIndex? }. One series → filled area; 2+ → lines + legend." },
          { name: "money", type: "boolean", desc: "Compact currency ticks on the axis, exact formatMoney in the tooltip." },
          { name: "formatValue / formatTick", type: "(value: number) => string", desc: "Override the tooltip's exact value / the axis tick (e.g. a percentage). Default by `money`." },
          { name: "allowDecimals", type: "boolean", desc: "Default true. Pass false when every figure is a whole number (a count, units, Rupiah), so the Y axis never ticks at 0.5 and a small maximum reads one tick per whole step (0, 1, 2), not an axis stretched to 0–4." },
        ],
        usage: `<TrendChart
  data={trendData}
  xKey="day"
  money
  series={[{ dataKey: "revenue", label: t("analytics.field.revenue"), colorIndex: 0 }]}
/>`,
        notes: "Colours come from CHART_SERIES in lib/chartTheme.ts — a fixed 4-slot order (blue, orange, teal, purple), never cycled, validated for colour-blind separation and contrast in both modes. Pin `colorIndex` so a metric keeps one colour across pages (revenue = slot 0). Never a second Y axis: two measures of different scale = two charts.",
        Demo: demo.TrendChartDemo,
      },
      {
        id: "bar-chart",
        name: "BarChart",
        file: "src/components/BarChart.tsx",
        summary: "The app's bar chart, for figures whose rows are ENTITIES (products, cashiers, customers, accounts) — bars run sideways, in the order given.",
        props: [
          { name: "data", type: "Record<string, string | number>[]", required: true, desc: "One row per entity, IN DISPLAY ORDER (the table's ranking)." },
          { name: "labelKey", type: "string", required: true, desc: "Row key for the category axis (the entity's name). A long name is cut to the axis width by its MEASURED width (a code in capitals is cut sooner than lowercase), never by a character count; the tooltip and the tick's title show it whole." },
          { name: "series", type: "BarSeries[]", required: true, desc: "{ dataKey, label, colorIndex? } — at most 4. 2+ → bars side by side + a legend." },
          { name: "money", type: "boolean", desc: "Compact currency ticks on the axis, exact formatMoney in the tooltip." },
          { name: "formatValue / formatTick", type: "(value: number) => string", desc: "Override the tooltip's exact value / the axis tick." },
          { name: "allowDecimals", type: "boolean", desc: "Default true. Pass false when every figure is a whole number (a count, units, Rupiah), so the value axis never ticks at 0.5 and a small maximum reads one tick per whole step (0, 1, 2), not an axis stretched to 0–4." },
        ],
        usage: `<ChartCard title={t("analytics.report.graph.money")} height={barChartHeight(rows.length, series.length)}>
  <BarChart data={rows} labelKey="name" money series={[{ dataKey: "s0", label: t("analytics.field.item_revenue"), colorIndex: 0 }]} />
</ChartCard>`,
        notes: "TrendChart's sibling under the same Charts HARD RULE: inside <ChartCard>, colours from CHART_SERIES (revenue = slot 0, never cycled, at most 4 series — split into another chart beyond), axes/grid/tooltip in Chakra tokens (lib/chartTheme.ts), no second value axis. Use it when the rows are entities (a ranking is not a trend); periods stay a TrendChart. Size the card with barChartHeight(rows, series) so every row keeps the same band at any page size. The tooltip is TrendChart's ChartTooltip.",
        Demo: demo.BarChartDemo,
      },
      {
        id: "barcode",
        name: "Barcode",
        file: "src/components/Barcode.tsx",
        summary: "CODE128 barcode as inline SVG — for product labels and anything scannable.",
        props: [
          { name: "value", type: "string", required: true, desc: "Data to encode. For products this is the SKU, since POS scans by exact-SKU match." },
          { name: "width", type: "number", desc: "Narrow-module width in px. Default 2 — higher is wider and easier to scan." },
          { name: "height", type: "number", desc: "Bar height in px. Default 60." },
          { name: "displayValue", type: "boolean", desc: "Print the value as text under the bars. Default true." },
          { name: "fontSize", type: "number", desc: "Size of that text in px. Default 14." },
          { name: "margin", type: "number", desc: "Quiet-zone margin in px. Default 10 — scanners need one, don't set it to 0." },
        ],
        usage: `<Barcode value={product.sku} height={50} fontSize={13} />`,
        notes:
          "Always black-on-white in BOTH themes: a barcode is an optical target, so inverting it in dark mode makes it unscannable and prints as a black rectangle. Encoding is jsbarcode, not a hand-rolled module table — a wrong table yields a symbol that prints perfectly and scans as a different string. CODE128 code set B only covers printable ASCII: check `isCode128Encodable` (lib/barcode.ts) before offering a Print action, since the backend's `printer.Code128Encodable` refuses the same inputs. An unencodable value renders a warning, never a fake symbol.",
        Demo: demo.BarcodeDemo,
      },
      {
        id: "expiry-badge",
        name: "ExpiryBadge",
        file: "src/components/ExpiryBadge.tsx",
        summary: "Days-to-expiry badge: ≤30d red, ≤90d orange, else green; relative localized label.",
        props: [
          { name: "expiry", type: "string", required: true, desc: "Date parseable by new Date() (YYYY-MM-DD)." },
        ],
        usage: `<ExpiryBadge expiry={batch.expiryDate} />`,
        Demo: demo.ExpiryBadgeDemo,
      },
      {
        id: "user-avatar",
        name: "UserAvatar",
        file: "src/components/UserAvatar.tsx",
        summary: "Profile picture with initials fallback; reads the THUMB rendition by default.",
        props: [
          { name: "userId", type: "string", required: true, desc: "Whose picture to load." },
          { name: "name", type: "string", required: true, desc: "Display name — drives the initials fallback and alt text." },
          { name: "version", type: "number", required: true, desc: "The user's avatarUpdatedAt (unix sec). 0 = no picture: skips the fetch entirely." },
          { name: "size", type: '"2xs" | "xs" | "sm" | "md" | "lg" | "xl" | "2xl"', desc: "Chakra Avatar size. Default \"sm\"." },
          { name: "full", type: "boolean", desc: "Load the ORIGINAL rendition instead of the thumbnail. Only for a deliberate full-size view." },
        ],
        usage: `<UserAvatar userId={user.id} name={displayName(user)} version={Number(user.avatarUpdatedAt)} size="xs" />`,
        notes:
          "Two-rendition HARD RULE: leave `full` off everywhere except a genuine full-size view — a table of 25 users on the original would pull megabytes. `version` doubles as the cache key, so a re-upload appears with no invalidate, and version=0 costs zero requests instead of fetching-then-discarding.",
        Demo: demo.UserAvatarDemo,
      },
      {
        id: "product-image",
        name: "ProductImage",
        file: "src/components/ProductImage.tsx",
        summary: "Product photo with a neutral box placeholder; reads the THUMB rendition by default.",
        props: [
          { name: "productId", type: "string", required: true, desc: "Whose picture to load." },
          { name: "name", type: "string", required: true, desc: "Display name — used as the alt text." },
          { name: "version", type: "number", required: true, desc: "The product's imageUpdatedAt (unix sec). 0 = no picture: skips the fetch entirely." },
          { name: "size", type: "number", desc: "Rendered square size in px. Default 40." },
          { name: "full", type: "boolean", desc: "Load the ORIGINAL rendition instead of the thumbnail. Only for a deliberate full-size view." },
          { name: "zoomable", type: "boolean", desc: "Clicking opens a lightbox with the ORIGINAL. Ignored when version === 0. The click is stopPropagation'd, so it is safe inside a clickable row." },
        ],
        usage: `<ProductImage productId={p.id} name={p.name} version={Number(p.imageUpdatedAt)} size={56} zoomable />`,
        notes:
          "Two-rendition HARD RULE: leave `full` off everywhere except a genuine full-size view (today only the product-detail picker). `zoomable` is the cheap way to offer the original — its lightbox fetches ORIGINAL only WHILE OPEN, so a list of 25 thumbnails never pulls the heavy bytes. The lightbox's Dialog.Root stays mounted and is driven by `open` (dialog-mount HARD RULE); only its content is lazyMount/unmountOnExit. In POS one product can occupy several search rows — one per sellable unit — and they all share one cache entry because `version` is the key. objectFit is `contain`, not `cover`: the thumb is already centre-cropped square, and cropping a product shot twice cuts the label off.",
        Demo: demo.ProductImageDemo,
      },
      {
        id: "product-item",
        name: "ProductItem",
        file: "src/components/products/ProductItem.tsx",
        summary: "A product's identity — thumbnail + name + SKU — read as one thing.",
        props: [
          { name: "product", type: "Pick<Product, id|name|sku|imageUpdatedAt>", required: true, desc: "Any Product satisfies it." },
          { name: "size", type: "number", desc: "Thumbnail edge in px. Default 56 (the Products table row)." },
          { name: "zoomable", type: "boolean", desc: "Clicking the thumbnail opens the ORIGINAL in a lightbox (stopPropagation'd — safe in a clickable row)." },
          { name: "meta", type: "ReactNode", desc: "Appended to the SKU line, e.g. \" · pcs\"." },
        ],
        usage: `<ProductItem product={m} zoomable />`,
        notes:
          "The always-on name cell of the Products table — not toggleable, because a row with its identity hidden is unusable. Reads the THUMB rendition (two-rendition HARD RULE); a product with imageUpdatedAt 0 costs no request.",
        Demo: demo.ProductItemDemo,
      },
      {
        id: "product-item-mobile",
        name: "ProductItemMobile",
        file: "src/components/products/ProductItemMobile.tsx",
        summary: "A product as one phone-width row: identity + sell price per unit + ready stock, tappable.",
        props: [
          { name: "product", type: "Pick<Product, id|name|sku|imageUpdatedAt|unit|unitPrice|readyStock|active>", required: true, desc: "Any Product satisfies it." },
          { name: "onClick", type: "() => void", desc: "Makes the row a button with a chevron. Omit for a read-only row." },
          { name: "stockLabel", type: "string", desc: "Pre-formatted ready stock (e.g. formatStock with the Units popover choice). Default \"<readyStock> <unit>\"." },
        ],
        usage: `<ProductItemMobile product={m} onClick={() => navigate(\`/products/\${m.id}\`)} />`,
        notes:
          "For 390px, where the Products table's columns don't fit. Sell-side data only (price, stock) — never cost — so the same row is safe for the till. Long names clamp to two lines; zero stock renders red; an archived product carries a badge. `ProductItemMobileSkeleton` (same file; `chevron` prop to match tappable rows) is the loading placeholder in the same shape.",
        Demo: demo.ProductItemMobileDemo,
      },
      {
        id: "manufacturer-list-item-mobile",
        name: "ManufacturerListItemMobile",
        file: "src/components/manufacturer/ManufacturerListItemMobile.tsx",
        summary: "A pabrik as one phone-width row: name + code + one contact line, tappable.",
        props: [
          { name: "manufacturer", type: "Pick<Manufacturer, id|code|name|phone|contactEmail|address|active>", required: true, desc: "Any Manufacturer satisfies it." },
          { name: "onClick", type: "() => void", desc: "Makes the row a button with a chevron. Omit for a read-only row." },
        ],
        usage: `<ManufacturerListItemMobile manufacturer={m} onClick={() => navigate(\`/inventory/manufacturers/\${m.id}\`)} />`,
        notes:
          "For 390px, where the Pabrik table's eight columns don't fit. Edit/Archive are deliberately absent — a thumb-sized row carrying destructive buttons is how a pabrik gets archived by accident; tapping opens the detail page, which has both. The contact line falls back phone → email → address, one line only (a second wrap pushes the code off its row), and an archived pabrik dims and carries a badge. Same Factory mark and muted square as <ManufacturerSelect>'s dropdown rows, at 40px rather than the product row's 48px photo slot — a mark scaled to photo size reads as a missing image. `ManufacturerListItemMobileSkeleton` (same file; `chevron` to match tappable rows) is the loading placeholder in the same shape.",
        Demo: demo.ManufacturerListItemMobileDemo,
      },
    ],
  },
  {
    id: "toolbar",
    labelKey: "toolbar",
    icon: SlidersHorizontal,
    entries: [
      {
        id: "date-range-filter",
        name: "DateRangeFilter",
        file: "src/components/DateRangeFilter.tsx",
        summary: "Grafana-style time-range picker: one button opening a popover with an optional which-date row, an absolute range and searchable quick ranges.",
        props: [
          { name: "value", type: "DateRange", required: true, desc: "{ preset, fromUnix, toUnix, customFrom?, customTo? } — from lib/dateRange." },
          { name: "onChange", type: "(next: DateRange) => void", required: true, desc: "Already resolved — send fromUnix/toUnix straight to the RPC." },
          { name: "size", type: '"xs" | "sm" | "md"', desc: "Control height. Default sm (toolbar size)." },
          { name: "fields", type: "DateFieldOption[]", desc: 'Which date columns the range can apply to, e.g. [{value:"created",label:"Created"}]. Omit on a surface with only one filterable date — the row then isn\'t rendered.' },
          { name: "field", type: "string", desc: 'The selected column. "" = Any date (the picker\'s own off state).' },
          { name: "onFieldChange", type: "(field: string) => void", desc: "Fires with the column value, or \"\" for Any date." },
        ],
        usage: `import { resolveRange, type DateRange } from "../lib/dateRange";

const [range, setRange] = useState<DateRange>(() => resolveRange("30d"));
<DateRangeFilter value={range} onChange={setRange} />
// then: useListSalesQuery({ fromUnix: BigInt(range.fromUnix), toUnix: BigInt(range.toUnix) })

// With a which-date row (list has several filterable dates):
const [dateField, setDateField] = useState("");   // "" = Any date
<DateRangeFilter
  value={range} onChange={setRange}
  fields={[{ value: "created", label: t("purchasing.dateCreated") },
           { value: "received", label: t("purchasing.dateReceived") }]}
  field={dateField} onFieldChange={setDateField}
/>
// then send NO bounds while the field is "":
//   dateField, fromUnix: dateField ? BigInt(range.fromUnix) : 0n, toUnix: ...`,
        notes: "The model lives in lib/dateRange.ts, not here: resolveRange (quick range → bounds, re-resolved against now), absoluteRange, rangeBounds, rangeLabel, parseAbsolute/formatAbsolute. Day-aligned ranges are [from, to) — the end is the start of the next day. Picking a quick range keeps its preset (re-resolved against now on every pick); typing bounds or using the calendar yields preset \"custom\", pinned to those instants. The inline calendar is the shared CalendarViews from components/DatePicker.tsx — reuse it for any new calendar surface, never re-implement the grids. The which-date row is a SegmentGroup, not an EnumSelect: a nested select popover inside this popover fights it for outside-click. Keep the field labels bare nouns (\"Created\", not \"By created date\") — they render as segments, and the trigger already reads \"Created · Last 30 days\".",
        Demo: demo.DateRangeFilterDemo,
      },
      {
        id: "columns-popover",
        name: "ColumnsPopover",
        file: "src/components/ColumnsPopover.tsx",
        summary: "One button → sectioned checkboxes for per-field column visibility, with a counter + Reset.",
        props: [
          { name: "value / onChange", type: "Set<string>", required: true, desc: 'Field ids, "<group>.<field>". Caller owns the state.' },
          { name: "groups", type: "GroupSpec[]", required: true, desc: "{ id, label, fields[], disabled?, disabledReason? } — a whole group can be disabled." },
          { name: "defaults", type: "Set<string>", desc: "What Reset restores. Defaults to every enabled field." },
        ],
        usage: `<ColumnsPopover value={visible} onChange={setVisible} groups={FIELD_GROUPS} />`,
        Demo: demo.ColumnsPopoverDemo,
      },
      {
        id: "stock-unit-popover",
        name: "StockUnitPopover",
        file: "src/components/StockUnitPopover.tsx",
        summary: "Per-base-unit radio groups picking how stock quantities render (base count vs strip/box).",
        props: [
          { name: "byBase", type: "StockUnitsByBase", required: true, desc: 'baseName → derivative ("" = raw base count).' },
          { name: "onChangeBase", type: "(baseName, deriv) => void", required: true, desc: "Persisted in usePreferencesStore by the caller." },
          { name: "groups", type: "StockUnitGroup[]", required: true, desc: "From unitGroupsFromCatalog(catalog, pageRows)." },
        ],
        usage: `<StockUnitPopover groups={groups} byBase={byBase} onChangeBase={setStockUnit} />`,
        notes:
          "Also exports StockUnitOptions — the popover body (the radio groups) on its own, for a surface that already is a container (the Products phone Filter sheet) where a nested popover would be a popup inside a popup.",
        Demo: demo.StockUnitPopoverDemo,
      },
      {
        id: "export-button",
        name: "ExportButton",
        file: "src/components/ExportButton.tsx",
        summary: "\"Export CSV\" with a loading state; failures go to the global toast.",
        props: [
          { name: "onExport", type: "() => Promise<void>", required: true, desc: "Fetch all matching rows, serialize, trigger the download." },
          { name: "disabled / size", type: "—", desc: "Passed through." },
        ],
        usage: `<ExportButton onExport={async () => downloadCsv("orders.csv", await fetchAllRows())} />`,
        Demo: demo.ExportButtonDemo,
      },
    ],
  },
  {
    id: "feedback",
    labelKey: "feedback",
    icon: MessageSquare,
    entries: [
      {
        id: "toast",
        name: "toast",
        file: "src/lib/toaster.tsx",
        summary: "Global toaster. Unhandled query/mutation errors already route here automatically.",
        props: [
          { name: "toast.success(title, description?)", type: "void", desc: "Confirmation after a mutation." },
          { name: "toast.info(title, description?)", type: "void", desc: "Neutral notice." },
          { name: "toast.error(title, description?)", type: "void", desc: "Handled failure." },
          { name: "toast.fromError(err, fallbackTitle?)", type: "void", desc: "Translates backend error tokens; genericizes unknown raw strings." },
        ],
        usage: `import { toast } from "../lib/toaster";

toast.success(t("customers.created"));
// opt a mutation out of the automatic toast:
useMutation({ …, meta: { silentError: true } });`,
        notes: "Field-attributable server errors belong on the field via useServerFormErrors, not in a toast.",
        Demo: demo.ToastDemo,
      },
    ],
  },
];

export const DEFAULT_GROUP = GROUPS[0].id;

export function findGroup(id: string | undefined): ComponentGroup | undefined {
  return GROUPS.find((g) => g.id === id);
}

export const TOTAL_ENTRIES = GROUPS.reduce((n, g) => n + g.entries.length, 0);
