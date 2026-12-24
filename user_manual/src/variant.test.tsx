import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";

import { hrefOf, slugFromPath } from "./route";
import { Only, VariantContext, W, type Variant } from "./variant";

// The variant components a page uses: <Only> and <W>.

const apotek: Variant = { type: "pharmacy", words: { product: "obat", productCap: "Obat" } };
const toko: Variant = { type: "retail", words: { product: "produk", productCap: "Produk" } };

const html = (v: Variant, node: React.ReactNode) => renderToStaticMarkup(<VariantContext value={v}>{node}</VariantContext>);

describe("variant components @MAN-1", () => {
  it("<Only> shows its text only in its type's build", () => {
    const node = (
      <>
        <Only type="pharmacy">apotek saja</Only>
        <Only type="retail">toko saja</Only>
        <Only type="pharmacy retail">keduanya</Only>
      </>
    );
    expect(html(apotek, node)).toBe("apotek sajakeduanya");
    expect(html(toko, node)).toBe("toko sajakeduanya");
  });

  it("<W> prints the shop's word, and an unknown key fails loudly", () => {
    expect(html(apotek, <>Cari <W k="product" /></>)).toBe("Cari obat");
    expect(html(toko, <>Daftar <W k="productCap" /></>)).toBe("Daftar Produk");
    expect(() => html(toko, <W k="nope" />)).toThrow(/no such word/);
    expect(() => renderToStaticMarkup(<W k="product" />)).toThrow(/no manual variant/);
  });
});

describe("addresses", () => {
  it("a page is <base><slug>; the base itself is the first page", () => {
    expect(slugFromPath("/manual/apotek/", "/manual/apotek/", "mulai")).toBe("mulai");
    expect(slugFromPath("/manual/apotek", "/manual/apotek/", "mulai")).toBe("mulai");
    expect(slugFromPath("/manual/apotek/kasir/", "/manual/apotek/", "mulai")).toBe("kasir");
    expect(hrefOf("/manual/toko/", "mulai", "mulai")).toBe("/manual/toko/");
    expect(hrefOf("/manual/toko/", "kasir", "mulai", "menerima-pembayaran")).toBe("/manual/toko/kasir#menerima-pembayaran");
  });
});
