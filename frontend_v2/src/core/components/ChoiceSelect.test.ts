import { readdirSync, readFileSync } from "node:fs";
import { dirname, join, relative, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

// Every choice list in frontend_v2 is Chakra's Select (ChoiceSelect, or a rich
// Select like WarehouseSelect), never the browser's native list box: San
// noticed the native drop-down on screenshots (card S1). A new NativeSelect or
// a raw <select> fails here.

const SRC = resolve(dirname(fileURLToPath(import.meta.url)), "../..");

function sources(dir: string): string[] {
  const out: string[] = [];
  for (const e of readdirSync(dir, { withFileTypes: true })) {
    const p = join(dir, e.name);
    if (e.isDirectory()) out.push(...sources(p));
    else if (/\.tsx?$/.test(e.name) && !/\.test\.tsx?$/.test(e.name)) out.push(p);
  }
  return out;
}

describe("selects", () => {
  it("frontend_v2 uses no native select @CHOICE-1", () => {
    const offenders: string[] = [];
    for (const f of sources(SRC)) {
      const code = readFileSync(f, "utf8")
        .replace(/\/\*[\s\S]*?\*\//g, "")
        .replace(/^\s*\/\/.*$/gm, "");
      if (/\bNativeSelect\b/.test(code) || /<select[\s>]/.test(code) || /chakra\.select\b/.test(code)) {
        offenders.push(relative(SRC, f));
      }
    }
    expect(offenders).toEqual([]);
  });
});
