import { readdirSync, readFileSync, statSync } from "node:fs";
import { join, relative } from "node:path";

import { create, type DescMessage, type MessageInitShape, toBinary } from "@bufbuild/protobuf";
import { Code, ConnectError } from "@connectrpc/connect";
import { toaster } from "@wargasipil/san-ui-kit";
import { afterEach, describe, expect, it, vi } from "vitest";

import { CommonErrSchema } from "@gen/error_iface/v1/error_pb";
import { ProductServiceErrSchema } from "@gen/inventory_iface/v1/product_pb";

import { friendly } from "../routes/categories/shared";
import { errorCode } from "./errors";
import i18n from "./i18n";
import { failedOptions, notify } from "./notify";

// The failed toast's second line (card E6, San 2026-12-23 "1a"): only the time,
// or a hidden server error's reference and the time; never a Connect code
// word, a number, "HTTP 500" or "NETWORK_ERROR". Its sentence is never raw.

function wireError<D extends DescMessage>(token: string, code: Code, desc: D, init: MessageInitShape<D>): ConnectError {
  const err = new ConnectError(token, code);
  err.details.push({ type: desc.typeName, value: toBinary(desc, create(desc, init)) });
  return err;
}

const skuTaken = () =>
  wireError("product.sku_taken", Code.AlreadyExists, ProductServiceErrSchema, {
    error: { case: "skuTaken", value: { sku: "PCT-500", productId: "p-1", productName: "Paracetamol 500" } },
  });
const hidden = () =>
  wireError("internal.error", Code.Internal, CommonErrSchema, { error: { case: "internal", value: { reference: "K7Q2ZP" } } });

// what the kit would put on the code line without the rule
const leaks = [
  new ConnectError("product.sku_taken", Code.FailedPrecondition),
  new ConnectError("fetch failed", Code.Unavailable),
  Object.assign(new Error("server error"), { status: 500 }),
  new TypeError("Failed to fetch"),
  Object.assign(new Error("x"), { code: 9 }),
  Object.assign(new Error("x"), { code: "failed_precondition" }),
];

describe("failed toast code line", () => {
  afterEach(() => vi.restoreAllMocks());

  it("is a hidden error's reference, else nothing @ERR-53", async () => {
    await i18n.changeLanguage("id");
    expect(errorCode(hidden())).toBe("K7Q2ZP");
    expect(errorCode(skuTaken())).toBe("");
    for (const e of leaks) expect(errorCode(e)).toBe("");
    expect(errorCode(undefined)).toBe("");
    expect(errorCode("boom")).toBe("");
    // an Error made from another keeps its reference through `cause`
    expect(errorCode(friendly(hidden()))).toBe("K7Q2ZP");
    expect(errorCode(friendly(skuTaken()))).toBe("");
  });

  it("fills the sentence from describeError, keeps a caller's own, ignores a caller's code @ERR-53", async () => {
    await i18n.changeLanguage("id");
    const o = failedOptions({ title: "Gagal menyimpan", error: new ConnectError("product.sku_taken", Code.FailedPrecondition), code: "FAILED_PRECONDITION" });
    expect(o.code).toBe("");
    expect(o.description).not.toMatch(/failed_precondition|sku_taken|\[/);
    expect(failedOptions({ title: "t", error: skuTaken() }).description).toBe("SKU PCT-500 sudah dipakai Paracetamol 500");
    expect(failedOptions({ title: "t", error: hidden() })).toMatchObject({ code: "K7Q2ZP", description: "Terjadi kesalahan (kode K7Q2ZP)." });
    expect(failedOptions({ title: "t", error: new ConnectError("fetch failed", Code.Unavailable) }).description).toBe(i18n.t("v2.unreachable"));
    expect(failedOptions({ title: "t", error: hidden(), description: "Nama wajib diisi" }).description).toBe("Nama wajib diisi");
    expect(failedOptions({ title: "t" })).toMatchObject({ code: "", description: undefined });
  });

  it("holds for every toast the kit raises, its own patterns included @ERR-53", async () => {
    await i18n.changeLanguage("id");
    const made = vi.spyOn(toaster, "create");
    const code = () => (made.mock.lastCall![0].meta as { code?: string }).code;
    const text = () => String(made.mock.lastCall![0].description);
    for (const e of leaks) {
      notify.failed({ title: "t", error: e });
      expect(code()).toBe("");
      notify.loadError({ title: "t", error: e, code: "TIMEOUT" });
      expect(code()).toBe("");
      expect(text()).not.toMatch(/\[[a-z_]+\]|failed_precondition|sku_taken/);
    }
    notify.failed({ title: "t", error: hidden() });
    expect(code()).toBe("K7Q2ZP");
    expect(text()).toBe("Terjadi kesalahan (kode K7Q2ZP).");
    notify.loadError({ title: "t", error: friendly(hidden()) });
    expect(code()).toBe("K7Q2ZP");
    expect(made.mock.lastCall![0].duration).toBe(Infinity);
  });

  it("every file takes notify from core/lib/notify, never straight from the kit @ERR-53", () => {
    const src = join(__dirname, "..", "..");
    const offenders: string[] = [];
    const walk = (dir: string) => {
      for (const name of readdirSync(dir)) {
        const p = join(dir, name);
        if (statSync(p).isDirectory()) walk(p);
        else if (/\.tsx?$/.test(name) && !p.endsWith(join("core", "lib", "notify.ts"))) {
          const s = readFileSync(p, "utf8");
          for (const m of s.matchAll(/import\s*\{([^}]*)\}\s*from\s*"@wargasipil\/san-ui-kit"/g)) {
            if (m[1].split(",").some((n) => n.trim() === "notify")) offenders.push(relative(src, p));
          }
        }
      }
    };
    walk(src);
    expect(offenders).toEqual([]);
  });
});
