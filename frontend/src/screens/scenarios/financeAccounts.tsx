import { Code } from "@connectrpc/connect";
import type { StoryObj } from "@storybook/react";
import { Route } from "react-router-dom";

import { FinanceService } from "../../gen/finance_iface/v1/finance_connect";
import { withPageContext } from "../../routes/dev/storyDecorators";
import { mockApi, mockRpc, mockRpcError } from "../../routes/dev/storyMocks";
import AccountDetail from "../../routes/finance/AccountDetail";
import Accounts from "../../routes/finance/Accounts";
import { financeHandlers, financeReadHandlers, newFinanceShop } from "./financeShop";

// Keuangan ▸ Akun — the account list, over the story ledger
// (routes/dev/financeFixtures.ts) served by a WRITEABLE fake server
// (financeShop.ts). Rendered by screens/{desktop,mobile}/pages/finance/
// AccountList.stories.tsx; this module is the one place its states are written.
//
// ListAccounts and GetAccountsSummary are both answered from ONE filtered set
// (filterAccounts), so the search box, the type picker and "show archived" all
// work live and the six tiles always describe the table under them — the
// filter-parity rule, demonstrated rather than claimed. Each story gets its own
// copy of the ledger, so an account created in one story is not in the next.

export const routes = (
  <>
    <Route path="/finance/accounts" element={<Accounts />} />
    {/* A row opens the REAL detail page; its own states live in
        scenarios/financeAccountDetail.tsx. */}
    <Route path="/finance/accounts/:id" element={<AccountDetail />} />
  </>
);

/** Everything but `title`, `render` and the device — the story files add those. */
export const meta = {
  component: Accounts,
  parameters: {
    router: { initialEntries: ["/finance/accounts"] },
    msw: mockApi(...financeHandlers()),
  },
  decorators: [withPageContext],
};

const story = (description: string, s: StoryObj = {}): StoryObj => ({
  ...s,
  parameters: { ...s.parameters, docs: { description: { story: description } } },
});

export const stories = {
  Owner: story(
    "The owner's view: six live accounts (two cash boxes, two banks, two e-wallets), the tiles " +
      "over them, and New account. OVO Toko sits below zero — a supplier payment took more than it " +
      "held — so its balance and the \"below zero\" tile are red. Filter by type, search by name, " +
      "bank or number, flip \"show archived\" to bring back Kas Lama; the tiles re-total each time. " +
      "New account writes into this story's ledger: try a bank account with no number (the form " +
      "refuses it), or the name \"bca operasional\" (finance.name_taken lands on the Name field).",
    { parameters: { msw: mockApi(...financeHandlers()) } },
  ),
  Admin: story(
    "The manager tier (PHARMACIST, shown as Admin): the same list and tiles, and no New account " +
      "button — every Keuangan write is OWNER-only in the proto. Only the READS are mocked here, so " +
      "a write control that slipped through would fail by name against the catch-all.",
    { parameters: { pageContext: { user: "admin" }, msw: mockApi(...financeReadHandlers()) } },
  ),
  Empty: story(
    "A fresh install: no accounts. The table says so in its own words (and invites the first one) " +
      "rather than the generic \"no results\" a search would give, and every tile reads Rp 0 / 0, " +
      "never blank.",
    { parameters: { msw: mockApi(...financeHandlers(newFinanceShop({ empty: true }))) } },
  ),
  Loading: story(
    "ListAccounts never answers: the table's spinner (skeleton rows on a phone). The tiles still " +
      "land — they are a separate query.",
    {
      parameters: {
        msw: mockApi(
          mockRpc(FinanceService, "listAccounts", { accounts: [], total: 0 }, { delay: "infinite" }),
          ...financeHandlers(),
        ),
      },
    },
  ),
  LoadFailed: story(
    "ListAccounts fails. The global QueryCache turns it into an error toast; the page itself falls " +
      "through to the empty cell.",
    {
      parameters: {
        msw: mockApi(
          mockRpcError(FinanceService, "listAccounts", Code.Unavailable, "database unavailable"),
          ...financeHandlers(),
        ),
      },
    },
  ),
};
