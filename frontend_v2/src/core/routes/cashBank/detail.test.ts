import { create } from "@bufbuild/protobuf";
import type { TFunction } from "i18next";
import { describe, expect, it } from "vitest";

import { AccountType, FinancialAccountSchema } from "@gen/finance_iface/v1/finance_pb";

import { tabsOf } from "./detail";
import { accountOf } from "./model";
import type { AccountData } from "./queries";

const t = ((key: string) => key) as unknown as TFunction;

const data: AccountData = {
  account: accountOf(create(FinancialAccountSchema, { id: "a1", name: "BCA", type: AccountType.BANK, status: 1 })),
  monthIn: 0n,
  monthOut: 0n,
  txnCount: 9,
  openingBalance: 0n,
  openingAt: 0n,
  reconcileDue: false,
};

type Tab = { value?: string; count?: number; tabs?: Tab[] };

function statementTab(statementCount?: number): Tab | undefined {
  const tree = tabsOf(t, data, statementCount) as unknown as readonly Tab[];
  return tree.flatMap((g) => g.tabs ?? [g]).find((x) => x.value === "statement");
}

describe("account detail tabs", () => {
  it("the Mutasi count is what the list shows under its period and kind, never the all-time total, and absent while loading @FIN-30", () => {
    expect(statementTab(6)?.count).toBe(6);
    expect(statementTab(0)?.count).toBe(0);
    expect(statementTab(undefined)?.count).toBeUndefined();
  });
});
