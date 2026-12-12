import { expect, test, type Page } from "@playwright/test";

// SummaryTile in isolation, in the real Storybook build (t_c7578b21 scenario 6): the stories the developer wrote
// measured from outside, independently of their own play functions.
//   6.  TooWideEvenAtTheFloor: a 16-digit figure in a 160 px tile is too wide even at the 12 px floor, so the currency
//       takes a line of its own ("-Rp") and the whole number the next; nothing reaches past the tile.
//   6b. PhoneTwoARow: 8 wide figures two a row in a 366 px and a 336 px row (a 390 and a 360 px phone): each one line,
//       inside its tile, >= 12 px; a figure that fits keeps 20 px.
//
// Needs a static Storybook (npm run build-storybook) served at JUSTMART_STORYBOOK_URL; skipped without it.

const SB = (process.env.JUSTMART_STORYBOOK_URL ?? "").replace(/\/$/, "");

type ValueGeo = {
  title: string | null;
  raw: string;
  font: number;
  lines: string[];
  overflowMark: boolean;
  /** Text boxes past the tile's inner edges (border box minus border), and past the value box. */
  outside: string[];
  pastValueBox: number;
  tileW: number;
  spans: Array<{ text: string; top: number; left: number; right: number }>;
};

async function story(page: Page, id: string) {
  await page.goto(`${SB}/iframe.html?id=${id}&viewMode=story`);
  await expect(page.locator("#storybook-root dd[title]").first()).toBeVisible({ timeout: 30_000 });
}

/** Every SummaryTile value in the story: its printed lines, font, title, and anything past the tile or the value box. */
async function values(page: Page): Promise<ValueGeo[]> {
  return page.evaluate(() => {
    const r1 = (v: number) => Math.round(v * 10) / 10;
    return Array.from(document.querySelectorAll("#storybook-root dl")).map((dl) => {
      const tile = dl.parentElement!;
      const dd = dl.children[1] as HTMLElement;
      const tb = tile.getBoundingClientRect();
      const cs = getComputedStyle(tile);
      const px = (v: string) => parseFloat(v) || 0;
      const inner = { l: tb.left + px(cs.borderLeftWidth), r: tb.right - px(cs.borderRightWidth), t: tb.top + px(cs.borderTopWidth), b: tb.bottom - px(cs.borderBottomWidth) };
      const db = dd.getBoundingClientRect();
      const outside: string[] = [];
      let pastValueBox = 0;
      const tw = document.createTreeWalker(tile, NodeFilter.SHOW_TEXT);
      for (let n = tw.nextNode(); n; n = tw.nextNode()) {
        const rg = document.createRange();
        rg.selectNodeContents(n);
        for (const rc of Array.from(rg.getClientRects())) {
          if (rc.width < 0.5) continue;
          if (rc.left < inner.l - 0.5 || rc.right > inner.r + 0.5 || rc.top < inner.t - 0.5 || rc.bottom > inner.b + 0.5) {
            outside.push(`"${n.textContent}" [${r1(rc.left)}..${r1(rc.right)} x ${r1(rc.top)}..${r1(rc.bottom)}] past [${r1(inner.l)}..${r1(inner.r)} x ${r1(inner.t)}..${r1(inner.b)}]`);
          }
          if (dd.contains(n)) pastValueBox = Math.max(pastValueBox, db.left - rc.left, rc.right - db.right);
        }
      }
      const lines: string[] = [];
      let lastTop: number | null = null;
      let line = "";
      const lw = document.createTreeWalker(dd, NodeFilter.SHOW_TEXT);
      for (let n = lw.nextNode(); n; n = lw.nextNode()) {
        const s = n.textContent ?? "";
        for (let i = 0; i < s.length; i++) {
          if (/\s/.test(s[i])) {
            line += " ";
            continue;
          }
          const rg = document.createRange();
          rg.setStart(n, i);
          rg.setEnd(n, i + 1);
          const top = Math.round((rg.getClientRects()[0] ?? rg.getBoundingClientRect()).top);
          if (lastTop !== null && Math.abs(top - lastTop) > 2) {
            lines.push(line.trim());
            line = "";
          }
          lastTop = top;
          line += s[i];
        }
      }
      if (line.trim()) lines.push(line.trim());
      return {
        title: dd.getAttribute("title"),
        raw: dd.textContent ?? "",
        font: Math.round(parseFloat(getComputedStyle(dd).fontSize) * 100) / 100,
        lines,
        overflowMark: dd.querySelector("[data-overflow]") !== null,
        outside,
        pastValueBox: r1(Math.max(pastValueBox, 0)),
        tileW: r1(tb.width),
        spans: Array.from(dd.querySelectorAll("span span")).map((s) => {
          const b = s.getBoundingClientRect();
          return { text: s.textContent ?? "", top: r1(b.top), left: r1(b.left), right: r1(b.right) };
        }),
      };
    });
  });
}

test.describe("SummaryTile stories (static Storybook)", () => {
  test.skip(!SB, "needs JUSTMART_STORYBOOK_URL: a static Storybook build served over http");

  test("6. TooWideEvenAtTheFloor: a 16-digit figure in a 160 px tile prints -Rp on one line and the whole number on the next, at the 12 px floor, nothing past the tile", async ({
    browser,
  }) => {
    const ctx = await browser.newContext({ storageState: { cookies: [], origins: [] }, viewport: { width: 800, height: 600 } });
    try {
      const page = await ctx.newPage();
      const errors: string[] = [];
      page.on("pageerror", (e) => errors.push(e.message));
      await story(page, "components-layout-summarytile--too-wide-even-at-the-floor");
      await page.waitForTimeout(500);
      const [v] = await values(page);
      test.info().annotations.push({ type: "TooWideEvenAtTheFloor", description: JSON.stringify(v) });
      await page.locator("#storybook-root").screenshot({ path: test.info().outputPath("too-wide-even-at-the-floor.png") });
      expect(v.tileW, "the tile is 160 px").toBe(160);
      expect(v.raw, "the figure, whole").toBe("-Rp\u00a09.999.999.999.999.999");
      expect(v.title, "the title is the whole figure").toBe(v.raw);
      expect(v.font, "shrunk to the 12 px floor, not below").toBe(12);
      expect(v.overflowMark, "marked too wide even at the floor").toBe(true);
      expect(v.lines, "the currency (with its minus sign) on one line, the whole number on the next").toEqual(["-Rp", "9.999.999.999.999.999"]);
      expect(v.outside, "nothing past the tile").toEqual([]);
      expect(v.pastValueBox, "nothing past the value box").toBeLessThanOrEqual(0.5);
      expect(errors).toEqual([]);
    } finally {
      await ctx.close();
    }
  });

  test("6b. PhoneTwoARow: 8 wide figures two a row in a 366 and a 336 px row, each one line inside its tile, >= 12 px, titled; 12.480 and Rp 0 keep 20 px", async ({
    browser,
  }) => {
    const ctx = await browser.newContext({ storageState: { cookies: [], origins: [] }, viewport: { width: 800, height: 1400 } });
    try {
      const page = await ctx.newPage();
      const errors: string[] = [];
      page.on("pageerror", (e) => errors.push(e.message));
      await story(page, "components-layout-summarytile--phone-two-a-row");
      await page.waitForTimeout(500);
      const vs = await values(page);
      test.info().annotations.push({ type: "PhoneTwoARow", description: JSON.stringify(vs.map((v) => `${v.title} @${v.tileW}: ${v.font}px ${JSON.stringify(v.lines)}`)) });
      await page.locator("#storybook-root").screenshot({ path: test.info().outputPath("phone-two-a-row.png") });
      expect(vs).toHaveLength(16);
      const problems: string[] = [];
      for (const v of vs) {
        const at = `${v.title} in a ${v.tileW} px tile at ${v.font}px ${JSON.stringify(v.lines)}`;
        if (v.title !== v.raw) problems.push(`${at}: title is not the figure ${JSON.stringify(v.raw)}`);
        if (v.lines.length !== 1) problems.push(`${at}: not one line`);
        if (v.font < 12) problems.push(`${at}: below 12 px`);
        if (v.outside.length) problems.push(`${at}: past the tile ${JSON.stringify(v.outside)}`);
        if (v.pastValueBox > 0.5) problems.push(`${at}: ${v.pastValueBox}px past its value box`);
        if (v.overflowMark) problems.push(`${at}: marked too wide at the floor`);
        if (["12.480", "Rp\u00a00"].includes(v.raw) && v.font !== 20) problems.push(`${at}: fits, but not at 20 px`);
      }
      expect(problems).toEqual([]);
      expect(errors).toEqual([]);
    } finally {
      await ctx.close();
    }
  });
});
