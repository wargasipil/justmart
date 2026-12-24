import { describe, expect, it } from "vitest";

import { LEGACY_LINKS, legacyFor } from "./legacy";

describe("old links", () => {
  it("send every moved address of the old frontend to the page that does its job now @LINK-1", () => {
    expect(legacyFor("/inventory")).toBe("/inventory/suppliers");
    expect(legacyFor("/inventory/products")).toBe("/products");
    expect(legacyFor("/purchasing/all")).toBe("/purchasing?q=all");
    for (const s of ["draft", "sent", "partial", "received", "closed", "voided"]) expect(legacyFor(`/purchasing/${s}`)).toBe(`/purchasing?q=${s}`);
    expect(legacyFor("/purchasing/suppliers")).toBe("/inventory/suppliers");
    expect(legacyFor("/finance")).toBe("/cash-bank");
    expect(legacyFor("/finance/accounts")).toBe("/cash-bank");
    expect(legacyFor("/finance/accounts/acc-7")).toBe("/cash-bank/acc-7");
    expect(legacyFor("/finance/report")).toBe("/cash-bank/recap");
    // addresses that kept their place are not touched
    expect(legacyFor("/purchasing/0b8d-po-id")).toBeUndefined();
    expect(legacyFor("/products")).toBeUndefined();
    expect(legacyFor("/finance/accounts/a/b")).toBeUndefined();
    // every target is a real v2 address, never another old one
    for (const { to } of LEGACY_LINKS) expect(legacyFor(to.split("?")[0]!.replace(":id", "x"))).toBeUndefined();
  });

  it("send v2.0's Kategori address to its place under Produk @MENU-4", () => {
    expect(legacyFor("/inventory/categories")).toBe("/products/categories");
    expect(legacyFor("/inventory/categories/cat-1")).toBe("/products/categories/cat-1");
    expect(legacyFor("/products/categories")).toBeUndefined();
  });
});
