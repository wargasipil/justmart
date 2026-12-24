import { create } from "@bufbuild/protobuf";
import { describe, expect, it } from "vitest";

import { Role } from "@gen/auth_iface/v1/policy_pb";
import { AccountEntrySchema, EntryKind } from "@gen/finance_iface/v1/finance_pb";

import i18n from "../../lib/i18n";
import { txnOf } from "./model";
import { statementCsv } from "./statementExport";
import { whoText } from "./statementColumns";

describe("Mutasi Oleh", () => {
  it("the download carries the Oleh column, empty when nobody was recorded @FIN-54", async () => {
    await i18n.changeLanguage("id");
    const rows = [
      txnOf(create(AccountEntrySchema, { id: "a", kind: EntryKind.SALE, amount: 20000n, occurredAt: 1_766_000_000n, actorId: "u1", actorName: "Dewi", actorRole: Role.CASHIER })),
      txnOf(create(AccountEntrySchema, { id: "b", kind: EntryKind.SALE, amount: 5000n, occurredAt: 1_766_000_100n })),
    ];
    const csv = statementCsv(rows, i18n.t, "id");
    expect(csv[0].who).toBe("Dewi · Kasir");
    expect(csv[1].who).toBe("");
    expect(csv[0].amount).toBe("20000");
    expect(whoText(i18n.t, rows[0])).toBe("Dewi · Kasir");
  });
});
