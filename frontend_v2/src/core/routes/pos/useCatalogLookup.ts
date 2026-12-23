import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useTranslation } from "react-i18next";

import type { Product } from "@gen/inventory_iface/v1/product_pb";

import { notify } from "../../lib/notify";
import { catalogIsPartial, exactSku, keepFound, mergeProducts } from "./model/cart";
import { findProducts } from "./queries";

// How long the till waits after the last keystroke before it asks the server
// for names beyond the loaded catalog.
export const SEARCH_DEBOUNCE_MS = 250;

// useCatalogLookup: the till's products = the loaded catalog plus what the
// server found beyond it. While the catalog is complete (fewer products than
// CATALOG_LIMIT) nothing is asked: search and scan stay on the device. When it
// is partial (CLAUDE.md "Dynamic data MUST search server-side"):
//   - a typed search (2+ characters) also asks the server, debounced, and the
//     matches join the list;
//   - scan(code) is the scanner's Enter: an exact SKU in what is loaded
//     answers at once; a miss asks the server for that exact SKU before the
//     till says nothing was found.
// A product found on the server is then a till product like any other: the
// same stock, price, prescription and expiry rules apply to it.
export function useCatalogLookup(catalog: readonly Product[], query: string) {
  const { t } = useTranslation();
  const [found, setFound] = useState<Product[]>([]);
  const partial = catalogIsPartial(catalog.length);
  const products = useMemo(() => mergeProducts(catalog, found), [catalog, found]);
  const productsRef = useRef(products);
  productsRef.current = products;

  useEffect(() => {
    const q = query.trim();
    if (!partial || q.length < 2) return;
    let live = true;
    const h = setTimeout(() => {
      findProducts(q)
        .then((res) => {
          if (live && res.length > 0) setFound((prev) => keepFound(prev, res));
        })
        // A failed background search leaves the loaded list as it is; the
        // scanner's own lookup (scan) reports a failure.
        .catch(() => undefined);
    }, SEARCH_DEBOUNCE_MS);
    return () => {
      live = false;
      clearTimeout(h);
    };
  }, [partial, query]);

  const scan = useCallback(
    async (code: string): Promise<Product | null> => {
      const local = exactSku(productsRef.current, code);
      if (local || !partial || !code.trim()) return local;
      try {
        const hit = exactSku(await findProducts(code.trim()), code);
        if (hit) setFound((prev) => keepFound(prev, [hit]));
        return hit;
      } catch (error) {
        notify.failed({ title: t("v2.pos.lookupFailed"), error });
        return null;
      }
    },
    [partial, t],
  );

  return { products, scan, partial };
}
