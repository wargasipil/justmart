import { createContext, useContext, type ReactNode } from "react";

// The build's variant, for the MDX components: <Only> shows its text only in
// one shop type's build, <W> prints the shop's own word (Obat / Produk,
// golongan / kelompok, apotek / toko) from the app's glossary. App.tsx
// provides it from virtual:manual-pages; tests provide their own.

export type ShopType = "pharmacy" | "retail";

export interface Variant {
  type: ShopType;
  words: Record<string, string>;
}

export const VariantContext = createContext<Variant | undefined>(undefined);

export function useVariant(): Variant {
  const v = useContext(VariantContext);
  if (!v) throw new Error("no manual variant: render inside <VariantContext value={...}>");
  return v;
}

// <Only type="pharmacy">...</Only>: the children appear only in that build.
// `type` may list both ("pharmacy retail") for text a future type (the
// restaurant) must not get.
export function Only({ type, children }: { type: string; children?: ReactNode }) {
  const v = useVariant();
  return type.split(/\s+/).includes(v.type) ? <>{children}</> : null;
}

// <W k="product" />: the word for this shop (product -> obat / produk). An
// unknown key is an error, so a typo never ships as a blank.
export function W({ k }: { k: string }) {
  const { words } = useVariant();
  const word = words[k];
  if (word === undefined) throw new Error(`<W k="${k}" />: no such word (have ${Object.keys(words).join(", ")})`);
  return <>{word}</>;
}
