import { Code } from "@connectrpc/connect";
import type { StoryObj } from "@storybook/react";
import type { HttpHandler } from "msw";
import { Route } from "react-router-dom";

import { CustomerService } from "../../gen/customer_iface/v1/customer_pb";
import { FinanceAnalyticService } from "../../gen/finance_iface/v1/finance_analytic_pb";
import { AccountStatus, FinanceService } from "../../gen/finance_iface/v1/finance_pb";
import { StockAnalyticService } from "../../gen/inventory_iface/v1/stock_analytic_pb";
import { ProductService } from "../../gen/inventory_iface/v1/product_pb";
import { type FilterItem, GroupType, type MetricKeys, SortType } from "../../gen/metric_iface/v1/metric_pb";
import { SaleAnalyticService } from "../../gen/pos_iface/v1/sale_analytic_pb";
import { Role } from "../../gen/auth_iface/v1/policy_pb";
import { UserService } from "../../gen/user_iface/v1/users_pb";
import { PB_GROUP, type TableGroup, metricById } from "../../lib/analytics/catalogue";
import AnalyticsReport from "../../routes/analytics/AnalyticsReport";
import {
  type Body,
  type Ledger,
  type Query,
  REPORT_ACCOUNTS,
  REPORT_CASHIERS,
  REPORT_CUSTOMERS,
  REPORT_PRODUCTS,
  buildLedger,
  metricFill,
  metricSearch,
  metricSummary,
} from "../../routes/dev/analyticsFixtures";
import { withPageContext } from "../../routes/dev/storyDecorators";
import { mockApi, mockRpc, mockRpcError, plain } from "../../routes/dev/storyMocks";

// /analytics over a fake shop (routes/dev/analyticsFixtures.ts). Both metric services are mocked as FUNCTIONS of the
// request, with the server's rules — the search ranks only keys with figures, the fill answers every asked key, a
// position reads a day's close — so the group select, the metric picker, the filters, the column sorts, the pager and
// the graph all work live in the story, and the headline is always the sum of every page's rows.
//
// Every story opens a report LINK (`?g&m&r…`): a bare /analytics would open the story user's remembered report from
// this browser's storage instead, which a story must not depend on.

export const routes = <Route path="/analytics" element={<AnalyticsReport />} />;

const GROUP_OF = new Map<GroupType, TableGroup>(
  (Object.entries(PB_GROUP) as [TableGroup, GroupType][]).filter(([g]) => g !== ("summary" as string)).map(([g, pb]) => [pb, g]),
);

function queryOf(filters: FilterItem[]): Query {
  const q: Query = { from: "", to: "" };
  for (const { f } of filters) {
    if (f.case === "dateRangeFilter") {
      q.from = f.value.dateMin;
      q.to = f.value.dateMax;
    } else if (f.case === "productFilter") q.product = f.value.productId;
    else if (f.case === "userFilter") q.user = f.value.userId;
    else if (f.case === "customerFilter") q.customer = f.value.customerId;
    else if (f.case === "accountFilter") q.accounts = f.value.accountIds;
  }
  return q;
}

function keysOf(keys: MetricKeys | undefined): string[] {
  const k = keys?.k;
  return k?.case === "days" ? k.value.days : k?.case === "ids" ? k.value.ids : [];
}

/** A body (proto field names, numbers) as the metric message's init (local names, int64 as bigint). */
function messageOf(metricId: string, body: Body): Record<string, bigint> {
  const def = metricById(metricId)!;
  return Object.fromEntries(def.fields.map((f) => [f.localName, BigInt(Math.round(body[f.name] ?? 0))]));
}

const CASE: Record<string, { byKey: string; summary: string }> = {
  "metrics/sales": { byKey: "salesByKey", summary: "salesSummary" },
  "metrics/sales/items": { byKey: "salesItemsByKey", summary: "salesItemsSummary" },
  "metrics/sales/refunds": { byKey: "salesRefundsByKey", summary: "salesRefundsSummary" },
  "metrics/stock/ready": { byKey: "readyStockByKey", summary: "readyStockSummary" },
  "metrics/finance/accounts": { byKey: "financeAccountsByKey", summary: "financeAccountsSummary" },
};

/** One service's MetricData answer, in the asked order. */
function dataAnswer(ledger: Ledger, asOfAgo: number) {
  return (req: { groupBy: GroupType; filters: FilterItem[]; keys?: MetricKeys; metricIds: string[] }) => {
    const q = queryOf(req.filters);
    const group = GROUP_OF.get(req.groupBy);
    const metricDatas = req.metricIds.map((id) => {
      const c = CASE[id]!;
      if (req.groupBy === GroupType.SUMMARY || !group) {
        return { m: { case: c.summary, value: messageOf(id, metricSummary(id, q, ledger)) } };
      }
      const items = metricFill(id, group, keysOf(req.keys), q, ledger);
      return {
        m: {
          case: c.byKey,
          value: { items: Object.fromEntries(Object.entries(items).map(([k, b]) => [k, messageOf(id, b)])) },
        },
      };
    });
    // The oneof case is chosen per metric at run time, which the typed init cannot follow; each value is still built
    // through the metric's own descriptor (messageOf), so a renamed field still fails loudly in the story.
    return { metricDatas, asOfUnix: BigInt(Math.floor(Date.now() / 1000) - asOfAgo) } as never;
  };
}

function searchAnswer(ledger: Ledger) {
  return (req: {
    groupBy: GroupType;
    filters: FilterItem[];
    sort?: { metricId: string; field: string; sortType: SortType };
    page?: { offset: number; limit: number };
  }) => {
    const group = GROUP_OF.get(req.groupBy)!;
    const { keys, hasNext } = metricSearch(
      req.sort!.metricId,
      req.sort!.field,
      req.sort!.sortType === SortType.ASC ? "asc" : "desc",
      group,
      queryOf(req.filters),
      ledger,
      req.page?.offset ?? 0,
      req.page?.limit ?? 25,
    );
    const time = ["daily", "weekly", "monthly", "yearly"].includes(group);
    return {
      keys: { k: time ? { case: "days" as const, value: { days: keys } } : { case: "ids" as const, value: { ids: keys } } },
      hasNext,
    };
  };
}

/** The names a page's rows and the filter pickers resolve. */
function nameHandlers(): HttpHandler[] {
  const users = REPORT_CASHIERS.map((u, i) => ({ id: u.id, name: u.name, email: u.email, role: i === 0 ? Role.OWNER : Role.CASHIER }));
  return [
    mockRpc(ProductService, "resolveProducts", (req) => ({
      products: REPORT_PRODUCTS.filter((p) => req.ids.includes(p.id)).map((p) => ({ id: p.id, name: p.name, sku: p.sku })),
    })),
    mockRpc(ProductService, "searchProducts", (req) => ({
      products: REPORT_PRODUCTS.filter((p) => p.name.toLowerCase().includes(req.query.toLowerCase())).slice(0, 20).map(plain),
    })),
    mockRpc(UserService, "resolveUsers", (req) => ({ users: users.filter((u) => req.ids.includes(u.id)) })),
    mockRpc(UserService, "searchUsers", (req) => ({
      users: users.filter((u) => u.name.toLowerCase().includes(req.query.toLowerCase())),
    })),
    mockRpc(CustomerService, "resolveCustomers", (req) => ({
      customers: REPORT_CUSTOMERS.filter((c) => req.ids.includes(c.id)),
    })),
    mockRpc(CustomerService, "searchCustomers", (req) => ({
      customers: REPORT_CUSTOMERS.filter((c) => c.name.toLowerCase().includes(req.query.toLowerCase())),
    })),
    mockRpc(FinanceService, "resolveAccounts", (req) => ({
      accounts: REPORT_ACCOUNTS.filter((a) => req.ids.includes(a.id)).map((a) => ({ ...a, status: AccountStatus.ACTIVE })),
    })),
    mockRpc(FinanceService, "searchAccounts", (req) => ({
      accounts: REPORT_ACCOUNTS.filter((a) => a.name.toLowerCase().includes(req.query.toLowerCase())).map((a) => ({
        ...a,
        status: AccountStatus.ACTIVE,
      })),
    })),
  ];
}

/** The whole fake server: the three metric services over one ledger, and the names. */
export function reportHandlers(opts: { empty?: boolean } = {}): HttpHandler[] {
  const ledger = buildLedger(opts);
  return [
    mockRpc(SaleAnalyticService, "metricSearch", searchAnswer(ledger)),
    mockRpc(SaleAnalyticService, "metricData", dataAnswer(ledger, 95)),
    mockRpc(StockAnalyticService, "metricSearch", searchAnswer(ledger)),
    mockRpc(StockAnalyticService, "metricData", dataAnswer(ledger, 40)),
    mockRpc(FinanceAnalyticService, "metricSearch", searchAnswer(ledger)),
    mockRpc(FinanceAnalyticService, "metricData", dataAnswer(ledger, 20)),
    ...nameHandlers(),
  ];
}

const at = (search: string) => ({ router: { initialEntries: [`/analytics?${search}`] } });

export const meta = {
  component: AnalyticsReport,
  parameters: {
    ...at("g=daily&m=metrics%2Fsales&r=30d"),
    msw: mockApi(...reportHandlers()),
  },
  decorators: [withPageContext],
};

const story = (description: string, s: StoryObj = {}): StoryObj => ({
  ...s,
  parameters: { msw: mockApi(...reportHandlers()), ...s.parameters, docs: { description: { story: description } } },
});

export const stories = {
  Owner: story(
    "The default report: Sales by day over the last 30 days, newest first. The headline is the same metric grouped " +
      "by SUMMARY — every day of the range, not the 25 on screen. Every day is a row, quiet ones included (a day the " +
      "browser lists from the range, so nothing is searched). Pick another group, add Ready stock, sort by a column, " +
      "turn the page: all of it runs against the fake server.",
  ),
  ProductRanking: story(
    "Rows are products, ranked by Product sales' item revenue: the metric owning the sorted field decides which rows " +
      "exist (a product with no sale in the range is not a row). Ready stock fills the same rows from the other " +
      "service; its figures are positions at the range's end, and its headline tiles say which day. The filter bar " +
      "shows Product but no Cashier: Ready stock cannot be narrowed by a cashier, and a filter shows only while every " +
      "chosen metric supports it.",
    {
      parameters: at("g=product&m=metrics%2Fsales%2Fitems%2Cmetrics%2Fstock%2Fready&r=30d"),
    },
  ),
  ByCashier: story(
    "Rows are cashiers, ranked by revenue. Names come from ResolveUsers, which the search started before the figures " +
      "arrived; the Customer and Cashier filters both show, since Sales supports them.",
    { parameters: at("g=user&m=metrics%2Fsales&r=90d") },
  ),
  ByCustomer: story(
    "Rows are customers. Walk-in sales (no customer) are their own row, so the rows still add up to the headline.",
    { parameters: at("g=customer&m=metrics%2Fsales&r=90d") },
  ),
  Refunds: story(
    "Sales beside Refunds by cashier: Refunds counts a refunded sale on the day of the REFUND (how many, how much, " +
      "and how many put the goods back on the shelf), and that same day Sales takes the sale back, so a past day never " +
      "changes. USER is the sale's cashier in both, so the two share their rows and their Cashier and Customer filters.",
    { parameters: at("g=user&m=metrics%2Fsales%2Cmetrics%2Fsales%2Frefunds&r=90d&s=metrics%2Fsales%2Frefunds:refund_amount:desc") },
  ),
  FilteredByCustomer: story(
    "A link carrying a filter (`?customer=<id>`): the picker's trigger names the customer through ResolveCustomers, " +
      "and the headline and every row narrow to that customer's sales. Add Ready stock and the filter is cleared, with " +
      "a toast saying why: stock cannot be narrowed by a customer.",
    { parameters: at(`g=daily&m=metrics%2Fsales&r=30d&customer=${REPORT_CUSTOMERS[0]!.id}`) },
  ),
  Accounts: story(
    "Cash flow (Keuangan's accounts) over the last 30 days: each account's balance at the start of the range, the " +
      "money in and out, and the balance at the end — closing = opening + in − out on every row, and the headline is " +
      "the sum of the rows on every figure. A balance is a position: the opening tile says it stands at the start of " +
      "the range's first day, the closing tile at the end of its last. Read straight from the ledger, whichever " +
      "warehouse is active.",
    { parameters: at("g=account&m=metrics%2Ffinance%2Faccounts&r=30d&s=metrics%2Ffinance%2Faccounts:closing_balance:desc") },
  ),
  AccountsByDay: story(
    "One account by day (`?acc=<id>`): each day opens on the previous day's close. The account filter narrows the " +
      "numbers, never which days exist. Add Sales and the filter is cleared, with a toast saying why: a sale cannot be " +
      "narrowed by an account.",
    { parameters: at(`g=daily&m=metrics%2Ffinance%2Faccounts&r=30d&acc=${REPORT_ACCOUNTS[0]!.id}`) },
  ),
  Graph: story(
    "The graph tab over periods: line charts, oldest first, one chart per stat type (money, counts). Sales has five " +
      "money fields, so its money chart holds four and splits the fifth into a second chart; revenue keeps colour slot 0.",
    { parameters: at("g=daily&m=metrics%2Fsales&r=30d&v=graph") },
  ),
  GraphByProduct: story(
    "The graph tab over products: bar charts in the table's order (its ranking), top to bottom.",
    { parameters: at("g=product&m=metrics%2Fsales%2Fitems&r=30d&v=graph") },
  ),
  Monthly: story("Months over the last year: a long range read as twelve rows instead of 365.", {
    parameters: at("g=monthly&m=metrics%2Fsales%2Cmetrics%2Fstock%2Fready&r=1y"),
  }),
  Admin: story("Admin reads the report exactly as the owner does (every metric service is OWNER + PHARMACIST).", {
    parameters: { pageContext: { user: "admin" } },
  }),
  NoMetric: story("No metric chosen: nothing is asked of the server, and the page says what to do.", {
    parameters: at("g=product&r=30d"),
  }),
  Empty: story(
    "A fresh install: no sale, no stock. A period table still lists every day (all zero); an entity table has no rows " +
      "and says so — switch the group to Product to see it.",
    { parameters: { msw: mockApi(...reportHandlers({ empty: true })) } },
  ),
  EmptyProducts: story("Products over a range with no sale: no rows, and the headline reads zero.", {
    parameters: { ...at("g=product&m=metrics%2Fsales%2Fitems&r=30d"), msw: mockApi(...reportHandlers({ empty: true })) },
  }),
  RangeTooLong: story(
    "A range longer than a year: the server would refuse it, so nothing is sent and the page says why.",
    { parameters: at("g=monthly&m=metrics%2Fsales&r=2024-01-01..2025-12-31") },
  ),
  Loading: story("MetricData never answers: the spinner where the rows will be, and \"—\" in the headline.", {
    parameters: {
      msw: mockApi(
        mockRpc(SaleAnalyticService, "metricData", {}, { delay: "infinite" }),
        ...reportHandlers(),
      ),
    },
  }),
  LoadFailed: story("Both sale RPCs fail: an error toast per failed call, and the report says it could not be loaded.", {
    parameters: {
      ...at("g=product&m=metrics%2Fsales%2Fitems&r=30d"),
      msw: mockApi(
        mockRpcError(SaleAnalyticService, "metricSearch", Code.Unavailable, "database unavailable"),
        mockRpcError(SaleAnalyticService, "metricData", Code.Unavailable, "database unavailable"),
        ...reportHandlers(),
      ),
    },
  }),
};
