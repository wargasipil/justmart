import { describe, expect, it } from "vitest";

import { IngredientStatus } from "@gen/inventory_iface/v1/recipe_pb";

import { pages } from "../menu";
import {
  barFill,
  daysOf,
  foodCostTone,
  levelOf,
  maskOf,
  packPriceText,
  percentText,
  soldDelta,
  stockLevel,
  stockText,
  unitPriceText,
  clockOk,
} from "./model";

const kg = { unit: "g", packUnit: "kg", packFactor: 1000n };
const egg = { unit: "butir", packUnit: "", packFactor: 0n };

describe("recipe screens model", () => {
  it("shows stock in the pack unit, a minus with the real sign, prices per unit and per pack @RESTO-25", () => {
    expect(stockText(600n, kg, "id")).toBe("0,6 kg");
    expect(stockText(4200n, kg, "id")).toBe("4,2 kg");
    expect(stockText(42000n, kg, "en")).toBe("42 kg");
    expect(stockText(180n, egg, "id")).toBe("180 butir");
    expect(stockText(-4n, { unit: "pcs", packUnit: "", packFactor: 0n }, "id")).toBe("\u22124 pcs");
    expect(unitPriceText(14000n, 1000n, "g", "id").replace(/\s/g, " ")).toBe("Rp 14/g");
    expect(unitPriceText(2500n, 1000n, "ml", "id").replace(/\s/g, " ")).toBe("Rp 2,5/ml");
    expect(unitPriceText(0n, 1n, "g", "id")).toBe("—");
    expect(packPriceText(14000n, 1000n, kg, "id").replace(/\s/g, " ")).toBe("Rp 14.000/kg");
    expect(packPriceText(2100n, 1n, egg, "id").replace(/\s/g, " ")).toBe("Rp 2.100/butir");
    expect(percentText(3000, "id")).toBe("30%");
    expect(percentText(1531, "id")).toBe("15,3%");
  });

  it("judges food cost, stock level, bar and sales change @RESTO-25", () => {
    expect(foodCostTone(3000, 3500, 32000n)).toBe("ok");
    expect(foodCostTone(4000, 3500, 32000n)).toBe("warn");
    expect(foodCostTone(4000, 0, 32000n)).toBe("neutral");
    expect(stockLevel(-4n, 50n)).toBe("minus");
    expect(stockLevel(600n, 2000n)).toBe("low");
    expect(stockLevel(42000n, 25000n)).toBe("ok");
    expect(levelOf(IngredientStatus.MINUS)).toBe("minus");
    expect(barFill(-4n, 50n)).toBe(0);
    expect(barFill(600n, 2000n)).toBeCloseTo(0.15);
    expect(barFill(42000n, 0n)).toBe(1);
    expect(soldDelta(412n, 381n)).toBe(8);
    expect(soldDelta(5n, 0n)).toBeNull();
  });

  it("reads selling days and hours @RESTO-25", () => {
    expect(daysOf(0).every(Boolean)).toBe(true);
    expect(maskOf([true, true, true, true, true, false, false])).toBe(0b0011111);
    expect(maskOf(Array(7).fill(true))).toBe(0);
    expect(daysOf(0b0011111)).toEqual([true, true, true, true, true, false, false]);
    expect(clockOk("06:00")).toBe(true);
    expect(clockOk("")).toBe(true);
    expect(clockOk("25:00")).toBe(false);
  });

  it("keeps lots and Bahan baku for managers only @RESTO-26", () => {
    expect(pages.ingredients.roles).toBe("managers");
    // Batch is core's page; the restaurant does not widen it.
    expect(pages.batches).toBeUndefined();
  });
});
