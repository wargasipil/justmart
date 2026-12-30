import { formatMoney, formatShortDate, type Lang } from "@wargasipil/san-ui-kit";
import type { TFunction } from "i18next";

import { Role } from "@gen/auth_iface/v1/policy_pb";
import type { DocumentEvent } from "@gen/history_iface/v1/history_pb";

import { roleKey } from "../../lib/roles";

// How a document's Riwayat (card HS1) reads: one event (an action token +
// structured detail, never stored prose) becomes a bold title, a detail line,
// for a draft edit the "what changed" box, and a dot colour. Texts live in
// texts.{id,en}.json under v2.history.*; docs/history.md lists the actions.

export const K = "v2.history.";

// Tone: blue = made / changed, amber = draft edit, green = money or goods in,
// red = refund / void / cancel / return, grey = no money (reprint, Selesai).
export type Tone = "blue" | "amber" | "green" | "red" | "grey";

export interface EventView {
  title: string;
  detail: string;
  diff?: string;
  tone: Tone;
}

type D = Record<string, unknown>;

function parse(json: string): D {
  try {
    const v = JSON.parse(json || "{}") as unknown;
    return v && typeof v === "object" ? (v as D) : {};
  } catch {
    return {};
  }
}

const num = (v: unknown) => (typeof v === "number" ? v : Number(v ?? 0) || 0);
const str = (v: unknown) => (typeof v === "string" ? v : v == null ? "" : String(v));
const list = (v: unknown): D[] => (Array.isArray(v) ? (v as D[]) : []);

function day(ymd: string, lang: Lang): string {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(ymd);
  return m ? formatShortDate({ year: +m[1], month: +m[2], day: +m[3] }, lang) : ymd;
}

export function eventView(t: TFunction, lang: Lang, ev: Pick<DocumentEvent, "action" | "detailJson">): EventView {
  const d = parse(ev.detailJson);
  const rp = (v: unknown) => formatMoney(num(v), lang);
  const join = (parts: (string | false | undefined)[]) => parts.filter(Boolean).join(t(`${K}sep`));
  const method = (v: unknown) => (str(v) ? t(`${K}method.${str(v)}`, { defaultValue: str(v) }) : "");
  const reason = (v: unknown) => (str(v) ? t(`${K}reason`, { reason: str(v) }) : "");
  const lines = (v: unknown) =>
    list(v)
      .map((l) => t(`${K}line`, { product: str(l.product), qty: num(l.qty), unit: str(l.unit) }).trim())
      .join(", ");
  // "tunai › Kas toko"; just the account when the money went straight into one.
  const into = (m: unknown, account: unknown) =>
    str(account) && method(m) ? t(`${K}into`, { method: method(m), account: str(account) }) : str(account) || method(m);
  const A = `${K}act.`;

  switch (ev.action) {
    // ---- Restock orders ----
    case "po.created":
      return {
        title: str(d.copied_from) ? t(`${A}po.copied`, { no: str(d.copied_from) }) : t(`${A}po.created`),
        detail: join([t(`${K}lines`, { count: num(d.lines) }), t(`${K}total`, { amount: rp(d.total) })]),
        tone: "blue",
      };
    case "po.edited":
      return { title: t(`${A}po.edited`), detail: "", diff: diffText(t, lang, d), tone: "amber" };
    case "po.sent":
      return { title: t(`${A}po.sent`), detail: str(d.supplier) ? t(`${A}po.sentTo`, { supplier: str(d.supplier) }) : "", tone: "blue" };
    case "po.received":
      return {
        title: t(`${A}po.received`, { no: str(d.receipt_no) }),
        detail: join([str(d.invoice_no) && t(`${A}po.invoice`, { no: str(d.invoice_no) }), lines(d.lines)]),
        tone: "green",
      };
    case "po.receipt_cancelled":
      return { title: t(`${A}po.receiptCancelled`, { no: str(d.receipt_no) }), detail: reason(d.reason), tone: "red" };
    case "po.receipt_replaced":
      return {
        title: t(`${A}po.receiptReplaced`, { old: str(d.old_receipt_no), no: str(d.receipt_no) }),
        detail: join([reason(d.reason), lines(d.lines)]),
        tone: "amber",
      };
    case "po.returned":
      return {
        title: t(`${A}po.returned`, { no: str(d.return_no), value: rp(d.value) }),
        detail: join([d.bill === true && t(`${A}po.bill`), reason(d.reason)]),
        tone: "red",
      };
    case "po.paid":
      return {
        title: t(`${A}po.paid`, { amount: rp(d.amount) }),
        detail: join([
          d.outside === true ? t(`${K}outside`) : str(d.account),
          num(d.credit) > 0 && t(`${A}po.credit`, { amount: rp(d.credit) }),
          num(d.outstanding) <= 0 ? t(`${K}settled`) : t(`${K}left`, { amount: rp(d.outstanding) }),
        ]),
        tone: "green",
      };
    case "po.closed":
      return { title: t(`${A}po.closed`), detail: t(`${A}po.closedDetail`), tone: "grey" };
    // Tutup PO (card BF2): the rest is no longer expected; the bill was cut.
    case "po.short_closed":
      return {
        title: t(`${A}po.shortClosed`),
        detail: join([
          reason(d.reason),
          list(d.lines).length > 0 && t(`${A}po.notComing`, { lines: lines(d.lines) }),
          t(`${A}po.billCut`, { from: rp(d.old_total), to: rp(d.total) }),
        ]),
        tone: "amber",
      };
    case "po.voided":
      return { title: t(`${A}po.voided`), detail: reason(d.reason), tone: "red" };

    // ---- Supplier returns ----
    case "rtn.created":
      return {
        title: t(`${A}rtn.created`),
        detail: join([
          t(`${A}rtn.createdDetail`, { count: num(d.lines), value: rp(d.value) }),
          str(d.po_no) && t(`${A}rtn.forPo`, { no: str(d.po_no) }),
        ]),
        tone: "blue",
      };
    case "rtn.sent":
      return { title: t(`${A}rtn.sent`), detail: rp(d.value), tone: "blue" };
    case "rtn.settled":
      return {
        title: t(`${A}rtn.settled`, { round: num(d.round) }),
        detail: join([
          num(d.money) > 0 && t(`${A}rtn.money`, { amount: rp(d.money) }),
          str(d.account),
          num(d.replaced) > 0 && t(`${A}rtn.replaced`, { amount: rp(d.replaced) }),
          num(d.loss) > 0 && t(`${A}rtn.loss`, { amount: rp(d.loss) }),
          num(d.open_lines) > 0 && t(`${A}rtn.open`, { count: num(d.open_lines) }),
        ]),
        tone: "green",
      };
    case "rtn.done":
      return { title: t(`${A}rtn.done`), detail: "", tone: "grey" };
    case "rtn.cancelled":
      return { title: t(`${A}rtn.cancelled`), detail: reason(d.reason), tone: "red" };

    // ---- Orders ----
    case "sale.created": {
      if (d.credit === true) {
        return {
          title: t(`${A}sale.createdCredit`),
          detail: join([
            num(d.down_payment) > 0 && `${t(`${A}sale.dp`, { amount: rp(d.down_payment), method: method(d.source) })}${str(d.account) ? ` › ${str(d.account)}` : ""}`,
            t(`${K}left`, { amount: rp(d.remaining) }),
            str(d.due_date) && t(`${K}due`, { date: day(str(d.due_date), lang) }),
          ]),
          tone: "blue",
        };
      }
      const tenders = list(d.tenders);
      return {
        title: t(`${A}sale.created`, { method: str(d.channel) || method(d.source) }),
        detail: join([
          rp(d.total),
          tenders.length > 1
            ? tenders.map((x) => `${method(x.method)} ${rp(x.amount)}`).join(", ")
            : str(d.account) && `› ${str(d.account)}`,
          num(d.change) > 0 && t(`${K}change`, { amount: rp(d.change) }),
        ]),
        tone: "blue",
      };
    }
    case "sale.payment_received":
      return {
        title: t(`${A}sale.paymentReceived`, { amount: rp(d.amount) }),
        detail: join([into(d.source, d.account), d.settled === true ? t(`${K}settled`) : t(`${K}left`, { amount: rp(d.remaining) })]),
        tone: "green",
      };
    case "sale.refunded":
      return {
        title: t(`${A}sale.refunded`, { count: num(d.count), amount: rp(d.amount) }),
        detail: join([
          lines(d.items),
          reason(d.reason),
          d.restocked === true ? t(`${A}sale.restocked`) : t(`${A}sale.moneyOnly`),
          str(d.account) && t(`${K}account`, { account: str(d.account) }),
        ]),
        tone: "red",
      };
    case "sale.voided":
      return { title: t(`${A}sale.voided`), detail: reason(d.reason), tone: "red" };
    case "sale.receipt_printed": {
      // The phone app's own Bluetooth printer says so (card JMF14-S).
      const bt = str(d.channel) === "BLUETOOTH" ? "Bluetooth" : "";
      return { title: d.first === false ? t(`${A}sale.reprinted${bt}`) : t(`${A}sale.printed${bt}`), detail: "", tone: "grey" };
    }
    case "sale.receipt_shared":
      return { title: t(`${A}sale.shared`), detail: "", tone: "grey" };
    case "sale.rx_attached":
      return { title: t(`${A}sale.rxAttached`), detail: str(d.rx_no), tone: "blue" };
    case "sale.rx_detached":
      return { title: t(`${A}sale.rxDetached`), detail: "", tone: "grey" };
    case "sale.table_opened":
      return {
        title: t(`${A}sale.tableOpened`, { table: str(d.table) }),
        detail: num(d.guests) > 0 ? t(`${A}sale.guests`, { count: num(d.guests) }) : "",
        tone: "blue",
      };
    case "sale.sent":
      return { title: t(`${A}sale.sent`), detail: lines(d.lines), tone: "blue" };
    case "sale.item_voided":
      return { title: t(`${A}sale.itemVoided`), detail: join([lines(d.lines), reason(d.reason)]), tone: "red" };
    case "sale.bill_requested":
      return { title: t(`${A}sale.billRequested`), detail: "", tone: "grey" };
    case "sale.table_moved":
      return { title: t(`${A}sale.tableMoved`, { from: str(d.from), to: str(d.to) }), detail: "", tone: "blue" };
    case "sale.merged":
      return { title: t(`${A}sale.merged`, { count: num(d.bills) + 1 }), detail: "", tone: "blue" };
    case "sale.split":
      return {
        title: num(d.parts) > 0 ? t(`${A}sale.splitEqual`, { count: num(d.parts) }) : t(`${A}sale.split`),
        detail: "",
        tone: "blue",
      };
    case "sale.served":
      return { title: t(`${A}sale.served`), detail: "", tone: "grey" };
    case "sale.part_paid":
      return {
        title: t(`${A}sale.partPaid`, { part: num(d.part), of: num(d.of), amount: rp(d.amount) }),
        detail: into(d.method, d.account),
        tone: "green",
      };
    default:
      return { title: t(`${A}other`), detail: "", tone: "grey" };
  }
}

// diffText: a draft edit's "what changed" ("Paracetamol 500 mg 3 → 5 box ·
// Omeprazole 20 mg ditambah 10 box · total Rp 1.250.000 → Rp 1.880.000").
export function diffText(t: TFunction, lang: Lang, d: D): string {
  const rp = (v: unknown) => formatMoney(num(v), lang);
  const out: string[] = [];
  for (const c of list(d.changes)) {
    const product = str(c.product);
    switch (c.kind) {
      case "qty":
        out.push(t(`${K}diff.qty`, { product, from: num(c.from), to: num(c.to), unit: str(c.unit) }).trim());
        break;
      case "price":
        out.push(t(`${K}diff.price`, { product, from: rp(c.from), to: rp(c.to) }));
        break;
      case "added":
        out.push(t(`${K}diff.added`, { product, qty: num(c.qty), unit: str(c.unit) }).trim());
        break;
      case "removed":
        out.push(t(`${K}diff.removed`, { product }));
        break;
      case "discount":
        out.push(t(`${K}diff.discount`, { product }));
        break;
      case "field": {
        const money = c.field === "cart_discount";
        out.push(
          t(`${K}diff.field.${str(c.field)}`, {
            from: money ? rp(c.from) : str(c.from) || "—",
            to: money ? rp(c.to) : str(c.to) || "—",
            defaultValue: str(c.field),
          }),
        );
        break;
      }
    }
  }
  if (num(d.total_from) !== num(d.total_to)) out.push(t(`${K}diff.total`, { from: rp(d.total_from), to: rp(d.total_to) }));
  return out.join(t(`${K}sep`));
}

// actorText: "Heri · Pemilik", or "Sistem · otomatis" for an automatic step.
// The name and role are the ones the person had at that moment.
export function actorText(t: TFunction, ev: Pick<DocumentEvent, "system" | "actorName" | "actorRole">): { name: string; role: string } {
  if (ev.system) return { name: t(`${K}system`), role: t(`${K}auto`) };
  return {
    name: ev.actorName || t(`${K}unknown`),
    role: ev.actorRole === Role.UNSPECIFIED ? "" : t(`dashboard.roles.${roleKey(ev.actorRole)}`),
  };
}
