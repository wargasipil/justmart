import { execFile } from "node:child_process";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { promisify } from "node:util";

import type { Browser, BrowserContext, Locator, Page, TestInfo } from "@playwright/test";

// Toolkit for the FAQ tutorial recorders (see faq/README.md and docs/videos.md).
//
// These are NOT tests: nothing is asserted, and `npm test` never runs them
// (they are *.rec.ts, outside src/). They drive the real app, frontend_v2 as a
// shop installs it, served by `justdev faq-shop` (a throwaway demo shop on
// 127.0.0.1, never the dev database), and capture it to
// faq/videos/<question>/tutorial.webm, so an FAQ answer shows the thing
// instead of describing it.
//
// What a recording needs that a test does not:
//   - It must be legible. Playwright renders no cursor and gives no narration,
//     so `studioChrome` injects a caption bar, a spotlight ring and a synthetic
//     cursor into every page.
//   - It must own its video file: the recorder opens its OWN context with
//     `recordVideo` and saves the result to a path we choose, scored with the
//     generated music bed.
//   - No login on camera: a backstage context signs in over the API and the
//     stage starts from its storage state.

export const VIDEO_SIZE = { width: 1280, height: 720 };

/** The shop `justdev faq-shop` serves (playwright.faq.config.ts starts it). */
export const SHOP = {
  url: process.env.FAQ_SHOP_URL ?? "http://127.0.0.1:18190",
  email: "owner@dev.local",
  password: "dev12345",
};

/**
 * Where a recorder writes its artifact: <repo>/faq/videos/<slug>/tutorial.webm.
 * Resolved from the config FILE (frontend_v2/), not `config.rootDir`, which is
 * the test folder.
 */
export function videoDest(testInfo: TestInfo, slug: string): string {
  const appDir = testInfo.config.configFile ? path.dirname(testInfo.config.configFile) : path.resolve(testInfo.config.rootDir, "..", "..");
  return path.resolve(appDir, "..", "faq", "videos", slug, "tutorial.webm");
}

/** Beat lengths (ms). Named so pacing is tuned in one place, not per line. */
export const BEAT = {
  /** Between two mechanical steps: long enough to see what moved. */
  short: 900,
  /** A caption the viewer only needs to glance at. */
  read: 2800,
  /** A caption carrying the actual answer. */
  dwell: 4400,
  /** A full-screen title / outro card. */
  card: 3800,
} as const;

/**
 * Injected into every page of the recording context, on every navigation.
 * Self-contained by necessity: addInitScript serializes the function, so it can
 * close over nothing.
 */
function studioChrome(): void {
  const ID = "__faq_studio";
  const mount = () => {
    if (document.getElementById(ID)) return;
    const root = document.createElement("div");
    root.id = ID;
    root.innerHTML = `
<style>
  #${ID} {
    position: fixed; inset: 0; z-index: 2147483647; pointer-events: none;
    font-family: ui-sans-serif, system-ui, -apple-system, "Segoe UI", Roboto, sans-serif;
  }
  #__faq_ring {
    position: fixed; left: 0; top: 0; width: 0; height: 0; border-radius: 10px;
    opacity: 0; transition: opacity .3s ease, left .4s cubic-bezier(.4,0,.2,1),
      top .4s cubic-bezier(.4,0,.2,1), width .4s cubic-bezier(.4,0,.2,1),
      height .4s cubic-bezier(.4,0,.2,1);
    box-shadow: 0 0 0 3px #3b82f6, 0 0 0 9999px rgba(15,23,42,.42);
  }
  #__faq_ring.on { opacity: 1; }
  #__faq_caption {
    position: fixed; left: 50%; bottom: 34px; transform: translateX(-50%);
    max-width: 78%; padding: 15px 24px; border-radius: 14px;
    background: rgba(15,23,42,.94); color: #f8fafc;
    font-size: 20px; line-height: 1.45; text-align: center;
    box-shadow: 0 12px 34px rgba(0,0,0,.4);
    opacity: 0; transition: opacity .25s ease;
  }
  #__faq_caption.on { opacity: 1; }
  #__faq_caption b { color: #93c5fd; font-weight: 600; }
  #__faq_card {
    position: fixed; inset: 0; display: flex; flex-direction: column;
    align-items: center; justify-content: center; gap: 18px; text-align: center;
    background: #0f172a; color: #f8fafc;
    opacity: 0; transition: opacity .4s ease;
  }
  #__faq_card.on { opacity: 1; }
  #__faq_card h1 { font-size: 40px; font-weight: 700; line-height: 1.25; max-width: 78%; margin: 0; }
  #__faq_card p { font-size: 21px; color: #94a3b8; line-height: 1.5; max-width: 66%; margin: 0; }
  #__faq_cursor {
    position: fixed; left: 0; top: 0; width: 22px; height: 22px; margin: -11px 0 0 -11px;
    border-radius: 50%; background: rgba(59,130,246,.3); border: 2px solid #3b82f6;
    opacity: 0; transition: opacity .2s ease;
  }
  #__faq_cursor.on { opacity: 1; }
  #__faq_cursor.tap { background: rgba(59,130,246,.75); }
</style>
<div id="__faq_ring"></div>
<div id="__faq_cursor"></div>
<div id="__faq_caption"></div>
<div id="__faq_card"><h1></h1><p></p></div>`;
    document.body.appendChild(root);

    const cursor = document.getElementById("__faq_cursor") as HTMLElement;
    window.addEventListener(
      "mousemove",
      (e) => {
        cursor.classList.add("on");
        cursor.style.transform = `translate(${e.clientX}px, ${e.clientY}px)`;
      },
      true,
    );
    window.addEventListener("mousedown", () => cursor.classList.add("tap"), true);
    window.addEventListener("mouseup", () => cursor.classList.remove("tap"), true);
  };
  if (document.body) mount();
  else document.addEventListener("DOMContentLoaded", mount);
}

// --- music -------------------------------------------------------------------

const run = promisify(execFile);

export const MUSIC = {
  /**
   * The looping bed, relative to faq/. Generated by faq/tools/make_music.py:
   * synthesized rather than licensed, so a video we hand to a shop owner
   * carries no third-party rights.
   */
  asset: path.join("assets", "music", "corporate-bed.opus"),
  /** Trim on top of the asset's own mastering (-20 dBFS RMS). */
  gainDb: -3,
  fadeIn: 1.5,
  fadeOut: 2.5,
} as const;

async function probeDuration(file: string): Promise<number> {
  const { stdout } = await run("ffprobe", ["-v", "error", "-show_entries", "format=duration", "-of", "default=nw=1:nk=1", file]);
  const seconds = Number.parseFloat(stdout.trim());
  if (!Number.isFinite(seconds)) throw new Error(`ffprobe gave no duration for ${file}`);
  return seconds;
}

/**
 * Mix the looping bed under the silent capture, fading in and out. The bed is
 * looped and cut to the video's own length; video is `-c:v copy` (scoring
 * never re-encodes the capture). Returns false when ffmpeg or the bed is
 * missing: the video is then written silent, never thrown away.
 */
async function score(silent: string, music: string, dest: string): Promise<boolean> {
  try {
    await fs.access(music);
  } catch {
    console.warn(`  ! music bed not found at ${music}: writing a silent video`);
    return false;
  }
  try {
    const duration = await probeDuration(silent);
    const fadeStart = Math.max(0, duration - MUSIC.fadeOut);
    await run("ffmpeg", [
      "-y", "-loglevel", "error",
      "-i", silent,
      "-stream_loop", "-1", "-i", music,
      "-filter_complex",
      `[1:a]volume=${MUSIC.gainDb}dB,afade=t=in:st=0:d=${MUSIC.fadeIn},afade=t=out:st=${fadeStart.toFixed(3)}:d=${MUSIC.fadeOut}[a]`,
      "-map", "0:v", "-map", "[a]",
      "-c:v", "copy",
      "-c:a", "libopus", "-b:a", "96k",
      "-t", duration.toFixed(3),
      dest,
    ]);
    return true;
  } catch (err) {
    console.warn(`  ! could not add music (${(err as Error).message.split("\n")[0]}): writing a silent video`);
    return false;
  }
}

type StorageState = Awaited<ReturnType<BrowserContext["storageState"]>>;

export type Backstage = { context: BrowserContext; page: Page; storageState: StorageState; warehouseId: string };

/**
 * A signed-in browser context that is NOT recorded: it seeds the scenario
 * before the camera rolls. Signs in over the API (no login form), picks the
 * default warehouse, and returns the storage state the stage starts from.
 */
export async function openBackstage(browser: Browser): Promise<Backstage> {
  const context = await browser.newContext({ viewport: VIDEO_SIZE, baseURL: SHOP.url });
  const page = await context.newPage();
  await page.goto("/favicon.svg");
  const warehouseId = await page.evaluate(async (who: { email: string; password: string }) => {
    const post = async (proc: string, body: unknown, token?: string) => {
      const res = await fetch(`/api/${proc}`, {
        method: "POST",
        headers: { "Content-Type": "application/json", ...(token ? { Authorization: `Bearer ${token}` } : {}) },
        body: JSON.stringify(body),
      });
      if (!res.ok) throw new Error(`${proc}: ${res.status} ${await res.text()}`);
      return res.json();
    };
    const tok = await post("user_iface.v1.AuthService/Login", who);
    const wh = await post("warehouse_iface.v1.WarehouseService/ListUserWarehouses", { limit: 100 }, tok.accessToken);
    const id = (wh.memberships || []).find((m: { isDefault?: boolean }) => m.isDefault)?.warehouseId ?? wh.warehouses?.[0]?.id ?? "";
    localStorage.setItem("justmart_access_token", tok.accessToken);
    localStorage.setItem("justmart_refresh_token", tok.refreshToken);
    localStorage.setItem("justmart_warehouse_id", id);
    localStorage.setItem("justmart_lang", "id");
    return id as string;
  }, { email: SHOP.email, password: SHOP.password });
  return { context, page, storageState: await context.storageState(), warehouseId };
}

export type Stage = {
  context: BrowserContext;
  page: Page;
  /** Note the current moment of the video under a name (thumbnail frames). */
  mark: (name: string) => void;
  /**
   * Close the recording, score it, and write the .webm to `dest` (absolute),
   * plus marks.json (the named moments, seconds) next to it.
   */
  save: (dest: string, opts?: { music?: string | null }) => Promise<string>;
};

/** Open the recording context: signed in, Indonesian UI, studio chrome on. */
export async function openStage(browser: Browser, storageState: StorageState): Promise<Stage> {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), "justmart-faq-"));
  const context = await browser.newContext({
    storageState,
    baseURL: SHOP.url,
    viewport: VIDEO_SIZE,
    recordVideo: { dir, size: VIDEO_SIZE },
    locale: "id-ID",
    // A recording plays at the speed a person reads it; motion stays on (the
    // app's own transitions are part of what the viewer sees).
  });
  await context.addInitScript(() => localStorage.setItem("justmart_lang", "id"));
  await context.addInitScript(studioChrome);

  const page = await context.newPage();
  const t0 = Date.now(); // the video starts with the page
  const marks: Record<string, number> = {};
  const mark = (name: string) => {
    marks[name] = Math.round((Date.now() - t0) / 100) / 10;
  };

  const save = async (dest: string, opts: { music?: string | null } = {}): Promise<string> => {
    const video = page.video();
    if (!video) throw new Error("recordVideo was not enabled on the stage context");
    await context.close(); // finalizes the .webm
    await fs.mkdir(path.dirname(dest), { recursive: true });
    await fs.rm(dest, { force: true });

    const silent = path.join(dir, "silent.webm");
    await video.saveAs(silent);
    await video.delete().catch(() => {});

    // dest is <repo>/faq/videos/<slug>/tutorial.webm, so faq/ is three levels up.
    const music = opts.music === undefined ? path.resolve(path.dirname(dest), "..", "..", MUSIC.asset) : opts.music;
    if (!music || !(await score(silent, music, dest))) {
      await fs.copyFile(silent, dest);
    }
    await fs.writeFile(path.join(path.dirname(dest), "marks.json"), JSON.stringify(marks, null, 2) + "\n");
    await fs.rm(dir, { recursive: true, force: true }).catch(() => {});
    return dest;
  };

  return { context, page, mark, save };
}

/** POST a Connect JSON RPC as the signed-in user. Throws on a non-2xx. */
// eslint-disable-next-line @typescript-eslint/no-explicit-any
export async function rpc<T = any>(page: Page, procedure: string, body: unknown): Promise<T> {
  return await page.evaluate(
    async (a: { procedure: string; body: unknown }) => {
      const token = localStorage.getItem("justmart_access_token");
      if (!token) throw new Error("not signed in: no access token in localStorage");
      const res = await fetch(`/api/${a.procedure}`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${token}`,
          "X-Warehouse-Id": localStorage.getItem("justmart_warehouse_id") ?? "",
        },
        body: JSON.stringify(a.body),
      });
      if (!res.ok) throw new Error(`${a.procedure}: ${res.status} ${await res.text()}`);
      return res.json();
    },
    { procedure, body },
  );
}

// --- narration ---------------------------------------------------------------

/** Show a caption and hold it. `text` may contain <b> for emphasis. */
export async function say(page: Page, text: string, hold: number = BEAT.read): Promise<void> {
  await page.evaluate((t) => {
    const el = document.getElementById("__faq_caption");
    if (!el) return;
    el.innerHTML = t;
    el.classList.add("on");
  }, text);
  await page.waitForTimeout(hold);
}

export async function hush(page: Page): Promise<void> {
  await page.evaluate(() => document.getElementById("__faq_caption")?.classList.remove("on"));
  await page.waitForTimeout(300);
}

/** Full-screen title / outro card. Covers the app while it holds. */
export async function card(page: Page, title: string, subtitle = "", hold: number = BEAT.card): Promise<void> {
  await page.evaluate(
    (a: { title: string; subtitle: string }) => {
      const el = document.getElementById("__faq_card");
      if (!el) return;
      el.querySelector("h1")!.textContent = a.title;
      el.querySelector("p")!.textContent = a.subtitle;
      el.classList.add("on");
    },
    { title, subtitle },
  );
  await page.waitForTimeout(hold);
  await page.evaluate(() => document.getElementById("__faq_card")?.classList.remove("on"));
  await page.waitForTimeout(500);
}

/** Show the opening card at once, before the page has painted (no white flash). */
async function cardNow(page: Page, title: string, subtitle = ""): Promise<void> {
  await page.evaluate(
    (a: { title: string; subtitle: string }) => {
      const el = document.getElementById("__faq_card");
      if (!el) return;
      el.style.transition = "none";
      el.querySelector("h1")!.textContent = a.title;
      el.querySelector("p")!.textContent = a.subtitle;
      el.classList.add("on");
      void el.offsetWidth;
      el.style.transition = "";
    },
    { title, subtitle },
  );
}

/**
 * Open the first page under the title card: the card is up before the app's
 * first paint, the page loads behind it, and `ready` must be on screen before
 * the card lifts (so the video opens on a finished page, never a blank one).
 */
export async function opening(page: Page, url: string, title: string, subtitle: string, ready: Locator): Promise<void> {
  await page.goto(url, { waitUntil: "commit" });
  await page.locator("#__faq_card").waitFor({ state: "attached" });
  await cardNow(page, title, subtitle);
  const start = Date.now();
  await ready.waitFor({ timeout: 30_000 });
  await page.waitForTimeout(Math.max(0, BEAT.card - (Date.now() - start)));
  await page.evaluate(() => document.getElementById("__faq_card")?.classList.remove("on"));
  await page.waitForTimeout(600);
}

/** Ring the target and dim everything else. Scrolls it into view first. */
export async function spotlight(page: Page, target: Locator, pad = 8): Promise<void> {
  await target.scrollIntoViewIfNeeded();
  await page.waitForTimeout(350); // let smooth-scroll settle before measuring
  const box = await target.boundingBox();
  if (!box) throw new Error("spotlight: target has no bounding box (not visible?)");
  await page.evaluate(
    (b: { x: number; y: number; w: number; h: number }) => {
      const ring = document.getElementById("__faq_ring");
      if (!ring) return;
      ring.style.left = `${b.x}px`;
      ring.style.top = `${b.y}px`;
      ring.style.width = `${b.w}px`;
      ring.style.height = `${b.h}px`;
      ring.classList.add("on");
    },
    { x: box.x - pad, y: box.y - pad, w: box.width + pad * 2, h: box.height + pad * 2 },
  );
  await page.waitForTimeout(450);
}

export async function unspotlight(page: Page): Promise<void> {
  await page.evaluate(() => document.getElementById("__faq_ring")?.classList.remove("on"));
  await page.waitForTimeout(320);
}

/** Glide the synthetic cursor to the target, pause, then click it. */
export async function click(page: Page, target: Locator): Promise<void> {
  await target.scrollIntoViewIfNeeded();
  const box = await target.boundingBox();
  if (box) {
    await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2, { steps: 24 });
    await page.waitForTimeout(400);
  }
  await target.click();
  await page.waitForTimeout(BEAT.short);
}

/** Type at a human rate so the viewer can follow what is being entered. */
export async function type(page: Page, target: Locator, text: string, delay = 55): Promise<void> {
  await click(page, target);
  await target.pressSequentially(text, { delay });
  await page.waitForTimeout(BEAT.short);
}

/** Paste a long value in one go (a token is pasted, never typed). */
export async function paste(page: Page, target: Locator, text: string): Promise<void> {
  await click(page, target);
  await target.fill(text);
  await page.waitForTimeout(BEAT.short);
}
