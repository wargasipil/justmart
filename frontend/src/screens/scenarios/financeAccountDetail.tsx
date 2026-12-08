import { Code } from "@connectrpc/connect";
import type { StoryObj } from "@storybook/react";
import { Route } from "react-router-dom";

import { FinanceService } from "../../gen/finance_iface/v1/finance_connect";
import { withPageContext } from "../../routes/dev/storyDecorators";
import { mockApi, mockRpc, mockRpcError } from "../../routes/dev/storyMocks";
import AccountDetail from "../../routes/finance/AccountDetail";
import Accounts from "../../routes/finance/Accounts";
import { financeHandlers, financeReadHandlers } from "./financeShop";

// One Keuangan account: details, the owner's actions and the statement — over
// the writeable fake server (financeShop.ts), so the actions WORK: Transfer
// posts two linked entries and both balances move, Capital in/out posts one,
// Reconcile posts the live difference as an adjustment, Archive/Restore flip
// the status. Each story builds its own ledger.
//
// The statement is ListAccountEntries as a function of the request (kind, the
// [from, to) range on occurred_at, newest seq first), so the date range picker
// (last 30 days by default), the kind filter and the pager all filter live.

export const routes = (
  <>
    <Route path="/finance/accounts" element={<Accounts />} />
    <Route path="/finance/accounts/:id" element={<AccountDetail />} />
  </>
);

export const meta = {
  component: AccountDetail,
  parameters: {
    router: { initialEntries: ["/finance/accounts/acc-kas-main"] },
    msw: mockApi(...financeHandlers()),
  },
  decorators: [withPageContext],
};

const story = (description: string, s: StoryObj = {}): StoryObj => ({
  ...s,
  parameters: { ...s.parameters, docs: { description: { story: description } } },
});

/** A story pinned to one account, over its own fresh ledger. */
const at = (id: string, extra: Record<string, unknown> = {}) => ({
  router: { initialEntries: [`/finance/accounts/${id}`] },
  msw: mockApi(...financeHandlers()),
  ...extra,
});

export const stories = {
  Owner: story(
    "Kas Toko Utama — the main till. The statement's last 30 days: a sale every evening (each links to its " +
      "order), the weekly \"Setor bank\" transfer to BCA (links to the other account), the owner's " +
      "prive, one refund and the last reconcile's −Rp 12.500 adjustment, each with the balance right " +
      "after it. Every action works: transfer to BCA and watch both balances move; reconcile with a " +
      "different count and the note becomes required (finance.note_required); Archive explains in " +
      "the confirm why it will be refused (it holds money and a warehouse posts its cash here).",
    { parameters: at("acc-kas-main") },
  ),
  Admin: story(
    "The same page for Admin (PHARMACIST): every figure, the whole statement — and no action " +
      "buttons, since every Keuangan write is OWNER-only. Only reads are mocked, so a stray write " +
      "would fail by name.",
    {
      parameters: at("acc-kas-main", {
        pageContext: { user: "admin" },
        msw: mockApi(...financeReadHandlers()),
      }),
    },
  ),
  Bank: story(
    "BCA Operasional: a bank account, so provider, number and holder show. It is where everything " +
      "ends up — the till's deposits, QRIS settlements, supplier payments (each links to its restock " +
      "order) — which makes it the busiest statement to filter by kind.",
    { parameters: at("acc-bca") },
  ),
  BelowZero: story(
    "OVO Toko, below zero: a supplier payment took more than it held. The balance, and every " +
      "balance-after from that payment on, are red — the figure the owner has to notice. Capital in " +
      "or a transfer from another account brings it back.",
    { parameters: at("acc-ovo") },
  ),
  Archived: story(
    "Kas Lama, archived: a zero balance and no warehouse using it. History stays readable; the " +
      "money actions are gone (an archived account takes no new money) and Restore replaces Archive.",
    { parameters: at("acc-old") },
  ),
  Loading: story("GetAccount never answers: the page-level spinner, before any chrome.", {
    parameters: at("acc-kas-main", {
      msw: mockApi(
        mockRpc(FinanceService, "getAccount", { account: undefined }, { delay: "infinite" }),
        ...financeHandlers(),
      ),
    }),
  }),
  NotFound: story(
    "A dead link: the neutral \"no results\" line WITH the Back button, so nobody is stranded.",
    {
      parameters: at("acc-does-not-exist", {
        msw: mockApi(
          mockRpcError(FinanceService, "getAccount", Code.NotFound, "finance.account_not_found"),
          ...financeHandlers(),
        ),
      }),
    },
  ),
};
