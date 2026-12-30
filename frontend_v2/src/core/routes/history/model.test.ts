import { create } from "@bufbuild/protobuf";
import { describe, expect, it } from "vitest";

import { Role } from "@gen/auth_iface/v1/policy_pb";
import { DocumentEventSchema } from "@gen/history_iface/v1/history_pb";

import i18n from "../../lib/i18n";
import { actorText, eventView } from "./model";

// How the Riwayat reads (card HS1): every action the server logs has its own
// words in both languages, a draft edit spells out what changed, and an
// automatic step reads "Sistem · otomatis".

const ev = (action: string, detail: object, extra: object = {}) =>
  create(DocumentEventSchema, { action, detailJson: JSON.stringify(detail), ...extra });

describe("Riwayat words", () => {
  it("a draft edit reads what changed @HIST-2", async () => {
    await i18n.changeLanguage("id");
    const v = eventView(
      i18n.t,
      "id",
      ev("po.edited", {
        changes: [
          { kind: "qty", product: "Paracetamol 500 mg", from: 3, to: 5, unit: "box" },
          { kind: "added", product: "Omeprazole 20 mg", qty: 10, unit: "box" },
          { kind: "removed", product: "Antasida" },
        ],
        total_from: 1_250_000,
        total_to: 1_880_000,
      }),
    );
    expect(v.title).toBe("Draf diubah");
    expect(v.tone).toBe("amber");
    expect(v.diff).toContain("Paracetamol 500 mg 3 → 5 box");
    expect(v.diff).toContain("Omeprazole 20 mg ditambah 10 box");
    expect(v.diff).toContain("Antasida dihapus");
    expect(v.diff).toMatch(/total Rp\s?1\.250\.000 → Rp\s?1\.880\.000/);
  });

  it("a receipt printed on the phone's Bluetooth printer says so @HIST-30", async () => {
    let lang: "id" | "en" = "id";
    const view = (detail: object) => eventView(i18n.t, lang, ev("sale.receipt_printed", detail)).title;
    await i18n.changeLanguage("id");
    expect(view({ channel: "BLUETOOTH", first: true })).toBe("Struk dicetak lewat Bluetooth");
    expect(view({ channel: "BLUETOOTH", first: false })).toBe("Struk dicetak ulang lewat Bluetooth");
    expect(view({ channel: "PRINTER", first: true })).toBe("Struk dicetak");
    expect(view({ channel: "BROWSER_PRINT", first: false })).toBe("Struk dicetak ulang");
    lang = "en";
    await i18n.changeLanguage("en");
    expect(view({ channel: "BLUETOOTH", first: true })).toBe("Receipt printed over Bluetooth");
    expect(view({ channel: "BLUETOOTH", first: false })).toBe("Receipt printed again over Bluetooth");
  });

  it("every logged action has its own title in id and en @HIST-28", async () => {
    const actions = [
      "po.created", "po.edited", "po.sent", "po.received", "po.receipt_cancelled", "po.receipt_replaced", "po.returned",
      "po.paid", "po.closed", "po.short_closed", "po.voided", "rtn.created", "rtn.sent", "rtn.settled", "rtn.done", "rtn.cancelled",
      "sale.created", "sale.payment_received", "sale.refunded", "sale.voided", "sale.receipt_printed", "sale.receipt_shared",
      "sale.rx_attached", "sale.rx_detached", "sale.table_opened", "sale.sent", "sale.item_voided", "sale.bill_requested",
      "sale.table_moved", "sale.merged", "sale.split", "sale.served", "sale.part_paid",
    ];
    for (const lang of ["id", "en"] as const) {
      await i18n.changeLanguage(lang);
      const other = eventView(i18n.t, lang, ev("nope", {})).title;
      for (const a of actions) {
        const v = eventView(i18n.t, lang, ev(a, { amount: 1000, total: 1000, round: 1, part: 1, of: 2 }));
        expect(v.title, `${lang} ${a}`).not.toBe(other);
        expect(v.title, `${lang} ${a}`).not.toMatch(/v2\.history|\{\{/);
        expect(v.detail, `${lang} ${a}`).not.toMatch(/v2\.history|\{\{/);
      }
    }
  });

  it("money rows name the account, or outside the accounts, and who; Sistem is automatic @HIST-8", async () => {
    await i18n.changeLanguage("id");
    expect(eventView(i18n.t, "id", ev("po.paid", { amount: 500000, outside: true, outstanding: 0 })).detail).toBe("di luar akun · lunas");
    expect(eventView(i18n.t, "id", ev("po.closed", {})).tone).toBe("grey");
    expect(actorText(i18n.t, ev("po.closed", {}, { system: true }))).toEqual({ name: "Sistem", role: "otomatis" });
    expect(actorText(i18n.t, ev("po.sent", {}, { actorName: "Rina", actorRole: Role.PHARMACIST }))).toEqual({ name: "Rina", role: "Admin" });
    const refund = eventView(i18n.t, "id", ev("sale.refunded", { count: 1, amount: 20000, items: [{ product: "Vitamin", qty: 2, unit: "pcs" }], reason: "rusak", restocked: false, account: "Kas" }));
    expect(refund.tone).toBe("red");
    expect(refund.detail).toBe("Vitamin 2 pcs · alasan: rusak · uang saja, barang tidak kembali · uang dari Kas");
  });
});
