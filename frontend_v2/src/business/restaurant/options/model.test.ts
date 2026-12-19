import { create } from "@bufbuild/protobuf";
import { describe, expect, it } from "vitest";

import { MenuOptionGroupSchema, MenuOptionSchema } from "@gen/inventory_iface/v1/modifier_pb";
import { SaleItemOptionSchema } from "@gen/pos_iface/v1/sale_pb";

import { canPick, chipsOf, hasChip, initialPicks, missing, pickedIds, ruleOf, tapChip, toggle, unitPrice } from "./model";

const opt = (id: string, priceDelta = 0n, more: { isDefault?: boolean; soldOut?: boolean } = {}) =>
  create(MenuOptionSchema, { id, name: id, priceDelta, ...more });
// The mockup's Nasi Goreng Kampung.
const level = create(MenuOptionGroupSchema, {
  id: "level",
  name: "Level pedas",
  required: true,
  maxSelect: 1,
  options: ["0", "1", "2", "3"].map((n) => opt(`l${n}`)),
});
const extra = create(MenuOptionGroupSchema, {
  id: "extra",
  name: "Tambahan",
  maxSelect: 3,
  options: [opt("telur", 4000n), opt("kerupuk", 2000n), opt("ayam", 6000n), opt("sosis", 3000n, { soldOut: true })],
});
const nasi = create(MenuOptionGroupSchema, {
  id: "nasi",
  name: "Nasi",
  maxSelect: 1,
  options: [opt("normal", 0n, { isDefault: true }), opt("besar", 5000n)],
});
const groups = [level, extra, nasi];

describe("options dialog", () => {
  it("starts from the defaults, or from the line being changed @RESTO-61", () => {
    expect(initialPicks(groups)).toEqual({ level: [], extra: [], nasi: ["normal"] });
    const line = [create(SaleItemOptionSchema, { optionId: "l3" }), create(SaleItemOptionSchema, { optionId: "telur" }), create(SaleItemOptionSchema, { optionId: "" })];
    expect(initialPicks(groups, line)).toEqual({ level: ["l3"], extra: ["telur"], nasi: [] });
  });

  it("picks one in a single group, up to the maximum in a multi group, never a sold-out option @RESTO-61", () => {
    let p = initialPicks(groups);
    p = toggle(p, level, "l1");
    p = toggle(p, level, "l3");
    expect(p.level).toEqual(["l3"]);
    expect(toggle(p, level, "l3").level).toEqual(["l3"]); // required: stays picked
    expect(toggle(p, nasi, "normal").nasi).toEqual([]); // optional: cleared
    p = toggle(toggle(toggle(p, extra, "telur"), extra, "kerupuk"), extra, "ayam");
    expect(p.extra).toEqual(["telur", "kerupuk", "ayam"]);
    const four = { ...extra, maxSelect: 2 } as typeof extra;
    expect(toggle({ ...p, extra: ["telur", "kerupuk"] }, four, "ayam").extra).toEqual(["telur", "kerupuk"]);
    expect(canPick({ ...p, extra: ["telur", "kerupuk"] }, four, "ayam")).toBe(false);
    expect(canPick(p, extra, "sosis")).toBe(false);
    expect(canPick(p, level, "l0")).toBe(true);
    expect(toggle(p, extra, "telur").extra).toEqual(["kerupuk", "ayam"]);
  });

  it("names the required groups still empty, and prices the dish live @RESTO-61", () => {
    const p = initialPicks(groups);
    expect(missing(groups, p).map((g) => g.name)).toEqual(["Level pedas"]);
    const q = toggle(toggle(p, level, "l3"), extra, "telur");
    expect(missing(groups, q)).toEqual([]);
    expect(unitPrice(32000n, groups, q)).toBe(36000n);
    expect(unitPrice(32000n, groups, toggle(q, nasi, "besar"))).toBe(41000n);
    expect(pickedIds(groups, q)).toEqual(["l3", "telur", "normal"]);
    expect(ruleOf(level)).toEqual({ required: true, key: "one", max: 1 });
    expect(ruleOf(extra)).toEqual({ required: false, key: "upTo", max: 3 });
  });

  it("offers the shop's own notes first, then the examples, and adds or removes a chip @RESTO-61", () => {
    expect(chipsOf(["less ice", "Tanpa bawang"], ["tanpa bawang", "pisah saus", "tidak pedas", "a", "b", "c"])).toEqual([
      "less ice",
      "Tanpa bawang",
      "pisah saus",
      "tidak pedas",
      "a",
      "b",
    ]);
    expect(tapChip("", "tanpa bawang")).toBe("tanpa bawang");
    expect(tapChip("tanpa bawang", "pisah saus")).toBe("tanpa bawang, pisah saus");
    expect(tapChip("tanpa bawang, pisah saus", "Tanpa Bawang")).toBe("pisah saus");
    expect(hasChip("tanpa bawang, pisah saus", "pisah saus")).toBe(true);
    expect(hasChip("tanpa bawang", "pisah")).toBe(false);
  });
});
