import { Code } from "@connectrpc/connect";
import type { StoryObj } from "@storybook/react";
import { Route } from "react-router-dom";

import { FinanceService } from "../../gen/finance_iface/v1/finance_connect";
import { withPageContext } from "../../routes/dev/storyDecorators";
import { mockApi, mockRpc, mockRpcError } from "../../routes/dev/storyMocks";
import FinanceReport from "../../routes/finance/FinanceReport";
import { financeHandlers, financeReadHandlers, newFinanceShop } from "./financeShop";

// Keuangan ▸ Laporan over the story ledger. GetFinanceReport is computed from
// the SAME entries the account pages read (financeReport in financeFixtures.ts:
// every local day or month in [from, to), each kind's signed total, opening +
// change = closing), so a period's closing figure is the sum of the balances
// the list shows. The range picker, the per day/month switch and the account
// filter all re-query live; the server's range tokens are mirrored
// (finance.range_too_long past 366 days).

export const routes = <Route path="/finance/report" element={<FinanceReport />} />;

export const meta = {
  component: FinanceReport,
  parameters: {
    router: { initialEntries: ["/finance/report"] },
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
    "This month, per day, every account. Each row runs opening → new accounts, sales, refunds, " +
      "supplier payments, transfers, capital, adjustments → change → closing; the totals row is the " +
      "whole range. Transfers net to \"—\" here because both sides are in the report — pick one " +
      "account (e.g. BCA) and they reappear as money in. Switch to per month and pick \"Last 90 " +
      "days\" to see two or three months; Export CSV downloads exactly the rows on screen.",
    { parameters: { msw: mockApi(...financeHandlers()) } },
  ),
  Admin: story(
    "Admin reads the report exactly as the owner does — it is a read RPC (OWNER + PHARMACIST).",
    { parameters: { pageContext: { user: "admin" }, msw: mockApi(...financeReadHandlers()) } },
  ),
  Empty: story(
    "A fresh install with no accounts: every day of the month is still a row (the server returns " +
      "every period, movement or not), all zero, and the per-account table says nothing held money.",
    { parameters: { msw: mockApi(...financeHandlers(newFinanceShop({ empty: true }))) } },
  ),
  Loading: story("GetFinanceReport never answers: the spinner under the toolbar.", {
    parameters: {
      msw: mockApi(
        mockRpc(FinanceService, "getFinanceReport", {}, { delay: "infinite" }),
        ...financeHandlers(),
      ),
    },
  }),
  LoadFailed: story(
    "GetFinanceReport fails: the translated error toast, and the empty tables under it.",
    {
      parameters: {
        msw: mockApi(
          mockRpcError(FinanceService, "getFinanceReport", Code.Unavailable, "database unavailable"),
          ...financeHandlers(),
        ),
      },
    },
  ),
};
