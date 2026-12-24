#!/usr/bin/env node
// Acceptance runner — docs/acceptances/**/*.md ↔ the tests that carry each row's Id.
//
//   1. base suites: the regular tests WITHOUT the acceptance-tagged ones
//   2. acceptance:  only the tests that carry an Id, per Test Type
//   3. report:      Status + Fail Reason written back into every row, index.md rebuilt
//
// How a test carries an Id (see docs/acceptances/README.md):
//   Go (unit + backend/e2e)   a `// acceptance: POS-1[, POS-2]` line right above `func TestX(`
//   Playwright                `test("…", { tag: "@POS-3" }, …)` or `@POS-3` in the title
//   Vitest unit / Storybook   `@POS-3` in the test name / the story `name` (frontend/ and frontend_v2/)
//
// Usage: node scripts/acceptance/run.mjs [--only ID|PREFIX|context[,…]] [--type t[,t]]
//        [--skip-base] [--postgres] [--stories] [--dry-run] [--report-only]
// --report-only rebuilds docs/acceptances/index.md counts from the rows as they are (after adding rows), runs nothing.
// Normally via `make acceptance ARGS="…"` / `make acceptance-check`.

import { spawn, spawnSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
const DOCS = path.join(ROOT, "docs", "acceptances");
const BACKEND = path.join(ROOT, "backend");
const FRONTEND = path.join(ROOT, "frontend");
const RUNS = path.join(ROOT, ".acceptance");

const STATUS = { not_tested: "⚪", verified: "🟢", unimplemented: "🟡", error: "🔴" };
const TYPES = { unit_test: "🟦", integration_test: "🟪", component_test: "🟧", e2e_test: "🟫" };
const ID_RE = /^[A-Z][A-Z0-9]*-\d+$/;
const TAG_SRC = "@([A-Z][A-Z0-9]*-\\d+)(?![0-9])";
const tagRe = () => new RegExp(TAG_SRC, "g");
const ANY_TAG = "@[A-Z][A-Z0-9]*-\\d+(?![0-9])";

// Same package lists as `make test-unit` / `make test-unit-postgres` (the Makefile exports them).
const GO_UNIT_PKGS = (process.env.GO_UNIT_PKGS ||
  "./internal/service/... ./internal/events/... ./internal/metric/... ./internal/auth/... ./internal/printer/... ./internal/licensegate/... ./internal/maintenance/... ./internal/server/... ./internal/web/... ./internal/justdev/... ./internal/business/... ./internal/config/...")
  .split(/\s+/).filter(Boolean);
const GO_UNIT_PG_PKGS = (process.env.GO_UNIT_PG_PKGS ||
  "./internal/service/... ./internal/events/... ./internal/metric/...")
  .split(/\s+/).filter(Boolean);
const GO_MIGRATION_PKGS = ["./migrations/...", "./internal/dbmigrate/..."];

const FRONTEND_V2 = path.join(ROOT, "frontend_v2");
const VITEST = path.join(FRONTEND, "node_modules", "vitest", "vitest.mjs");
const VITEST_V2 = path.join(FRONTEND_V2, "node_modules", "vitest", "vitest.mjs");
const hasV2 = () => fs.existsSync(VITEST_V2);
// The user manual (user_manual/: Vite + MDX, built twice into dist/apotek + dist/toko).
const MANUAL = path.join(ROOT, "user_manual");
const VITEST_MANUAL = path.join(MANUAL, "node_modules", "vitest", "vitest.mjs");
const hasManual = () => fs.existsSync(VITEST_MANUAL);
const PLAYWRIGHT = path.join(FRONTEND, "node_modules", "@playwright", "test", "cli.js");
// Browser acceptance tests in Go (san_e2e): the package, relative to backend/.
const GO_BROWSER_DIR = "e2e/browser";

// ---------------------------------------------------------------- args

function parseArgs(argv) {
  const o = { base: true, only: [], types: null, postgres: false, stories: false, dryRun: false, reportOnly: false };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    const val = () => (a.includes("=") ? a.slice(a.indexOf("=") + 1) : argv[++i]);
    if (a === "--skip-base") o.base = false;
    else if (a === "--postgres") o.postgres = true;
    else if (a === "--stories") o.stories = true;
    else if (a === "--dry-run" || a === "--check") o.dryRun = true;
    else if (a === "--report-only") o.reportOnly = true;
    else if (a.startsWith("--only")) o.only.push(...val().split(",").map((s) => s.trim()).filter(Boolean));
    else if (a.startsWith("--type")) o.types = val().split(",").map((s) => s.trim());
    else if (a === "-h" || a === "--help") {
      console.log(fs.readFileSync(fileURLToPath(import.meta.url), "utf8").split("\n").slice(0, 17).join("\n"));
      process.exit(0);
    } else throw new Error(`unknown argument: ${a}`);
  }
  for (const t of o.types ?? []) if (!TYPES[t]) throw new Error(`unknown --type ${t} (${Object.keys(TYPES).join(", ")})`);
  return o;
}

// ---------------------------------------------------------------- markdown

function walk(dir, pred, out = []) {
  if (!fs.existsSync(dir)) return out;
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    if (e.name === "node_modules" || e.name === "gen" || e.name.startsWith(".")) continue;
    const p = path.join(dir, e.name);
    if (e.isDirectory()) walk(p, pred, out);
    else if (pred(p)) out.push(p);
  }
  return out;
}

const rel = (p, from = ROOT) => path.relative(from, p).split(path.sep).join("/");

function splitRow(line) {
  let s = line.trim();
  if (!s.startsWith("|")) return null;
  s = s.slice(1);
  if (s.endsWith("|") && !s.endsWith("\\|")) s = s.slice(0, -1);
  const cells = [];
  let cur = "";
  for (let i = 0; i < s.length; i++) {
    if (s[i] === "\\" && s[i + 1] === "|") { cur += "\\|"; i++; continue; }
    if (s[i] === "|") { cells.push(cur); cur = ""; continue; }
    cur += s[i];
  }
  cells.push(cur);
  return cells;
}

const COLS = { id: "id", name: "scenario name", type: "test type", given: "given", when: "when", then: "then", status: "status", reason: "fail reason" };
const tokenOf = (cell, dict) => Object.keys(dict).find((k) => new RegExp(`(^|[^a-z_])${k}([^a-z_]|$)`).test(cell)) ?? null;

function loadDocs() {
  const files = walk(DOCS, (p) => p.endsWith(".md") && !["readme.md", "index.md"].includes(path.basename(p).toLowerCase()));
  const docs = [];
  for (const file of files.sort()) {
    const text = fs.readFileSync(file, "utf8");
    const eol = text.includes("\r\n") ? "\r\n" : "\n";
    const lines = text.split(/\r?\n/);
    const rows = [];
    for (let i = 0; i < lines.length; i++) {
      const head = splitRow(lines[i]);
      if (!head) continue;
      const names = head.map((c) => c.trim().toLowerCase());
      if (names[0] !== "id" || !names.includes("status")) continue;
      const col = {};
      for (const [k, n] of Object.entries(COLS)) col[k] = names.indexOf(n);
      let j = i + 2; // skip the |---| line
      for (; j < lines.length; j++) {
        const cells = splitRow(lines[j]);
        if (!cells) break;
        const g = (k) => (col[k] >= 0 ? (cells[col[k]] ?? "").trim() : "");
        rows.push({
          file, line: j, cells, col,
          id: g("id"), name: g("name"),
          type: tokenOf(g("type"), TYPES), rawType: g("type"),
          status: tokenOf(g("status"), STATUS), rawStatus: g("status"),
          reason: g("reason"),
          context: rel(file, DOCS).replace(/\.md$/, ""),
        });
      }
      i = j - 1;
    }
    docs.push({ file, eol, lines, rows });
  }
  return docs;
}

function setCell(row, key, value) {
  const i = row.col[key];
  if (i < 0) return;
  const old = row.cells[i] ?? "";
  const lead = old.match(/^\s*/)[0];
  const trail = old.match(/\s*$/)[0];
  row.cells[i] = value === "" ? (lead || trail ? " " : "") : `${lead}${value}${trail}`;
}

function writeDoc(doc) {
  for (const r of doc.rows) doc.lines[r.line] = `|${r.cells.join("|")}|`;
  fs.writeFileSync(doc.file, doc.lines.join(doc.eol));
}

const mdEscape = (s) => s.replace(/\|/g, "\\|").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/\s+/g, " ").trim();

// ---------------------------------------------------------------- static scan

function scanTests() {
  const tests = [];
  // Go: `// acceptance: ID, ID` above `func TestX(`.
  for (const file of walk(BACKEND, (p) => p.endsWith("_test.go"))) {
    const lines = fs.readFileSync(file, "utf8").split(/\r?\n/);
    for (let i = 0; i < lines.length; i++) {
      const m = lines[i].match(/^\s*\/\/\s*acceptance:\s*(.+)$/i);
      if (!m) continue;
      const ids = m[1].split(/[\s,]+/).filter((x) => ID_RE.test(x));
      for (let j = i + 1; j < Math.min(lines.length, i + 30); j++) {
        const f = lines[j].match(/^func (Test\w+)\(/);
        if (f) {
          const dir = rel(path.dirname(file), BACKEND);
          // backend/e2e/browser = browser acceptance tests on san_e2e (e2e_test);
          // the rest of backend/e2e = over-the-wire API tests (integration_test).
          const type = dir === GO_BROWSER_DIR || dir.startsWith(`${GO_BROWSER_DIR}/`) ? "e2e_test"
            : dir === "e2e" || dir.startsWith("e2e/") ? "integration_test" : "unit_test";
          tests.push({ kind: "go", type, dir, func: f[1], ids, file: rel(file) });
          break;
        }
        if (!/^\s*(\/\/.*)?$/.test(lines[j])) break;
      }
    }
  }
  // TS: `@ID` anywhere in the file; the runtime report says which test carries it.
  const ts = [
    ...walk(path.join(FRONTEND, "src"), (p) => /\.test\.ts$/.test(p)).map((f) => [f, "vitest-unit", "unit_test"]),
    ...walk(path.join(FRONTEND_V2, "src"), (p) => /\.test\.tsx?$/.test(p)).map((f) => [f, "vitest-v2", "unit_test"]),
    ...walk(path.join(MANUAL, "src"), (p) => /\.test\.tsx?$/.test(p)).map((f) => [f, "vitest-manual", "unit_test"]),
    ...walk(path.join(FRONTEND, "src"), (p) => /\.stories\.tsx$/.test(p)).map((f) => [f, "vitest-story", "component_test"]),
    ...walk(path.join(FRONTEND, "tests", "e2e"), (p) => /\.spec\.ts$/.test(p)).map((f) => [f, "playwright", "e2e_test"]),
  ];
  for (const [file, kind, type] of ts) {
    const ids = [...new Set([...fs.readFileSync(file, "utf8").matchAll(tagRe())].map((m) => m[1]))];
    if (ids.length) tests.push({ kind, type, file: rel(file), ids });
  }
  return tests;
}

const carrierLabel = (t) => (t.kind === "go" ? `${t.dir}.${t.func}` : t.file.replace(/^frontend\//, ""));

// ---------------------------------------------------------------- processes

function run(cmd, args, { cwd = ROOT, env = {}, capture = false, label } = {}) {
  return new Promise((resolve) => {
    const started = Date.now();
    console.log(`\n▶ ${label ?? cmd} \n  $ ${[cmd, ...args].map((a) => (/\s|[()|^?*]/.test(a) ? JSON.stringify(a) : a)).join(" ")}`);
    const child = spawn(cmd, args, { cwd, env: { ...process.env, ...env }, stdio: capture ? ["ignore", "pipe", "pipe"] : "inherit" });
    let out = "";
    let err = "";
    if (capture) {
      child.stdout.on("data", (d) => {
        out += d;
        // Progress for Go -json: print each top-level result as it lands.
        for (const line of String(d).split("\n")) {
          if (!line.startsWith("{")) continue;
          try {
            const ev = JSON.parse(line);
            if (ev.Test && !ev.Test.includes("/") && ["pass", "fail", "skip"].includes(ev.Action))
              console.log(`  ${ev.Action === "pass" ? "✓" : ev.Action === "fail" ? "✗" : "-"} ${ev.Test} (${ev.Elapsed ?? 0}s)`);
          } catch { /* partial line */ }
        }
      });
      child.stderr.on("data", (d) => { err += d; process.stderr.write(d); });
    }
    child.on("error", (e) => { err += String(e); });
    child.on("close", (code) => {
      const secs = Math.round((Date.now() - started) / 1000);
      console.log(`  ${code === 0 ? "✓" : "✗"} ${label ?? cmd} — exit ${code}, ${secs}s`);
      resolve({ code, out, err, secs });
    });
  });
}

const alt = (xs) => xs.map((x) => x.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")).join("|");

// ---------------------------------------------------------------- result parsing

function goReason(lines, skipped) {
  const ls = lines.join("").split(/\r?\n/);
  if (!skipped) {
    // testify: "\tError:      \tmsg" + "\t            \tcontinuation" + "\tMessages:   \tmsg"
    let msg = null;
    let messages = "";
    for (const l of ls) {
      const e = l.match(/^\s*\tError:\s*\t(.*)$/);
      if (e && msg === null) { msg = [e[1]]; continue; }
      const mm = l.match(/^\s*\tMessages:\s*\t(.*)$/);
      if (mm) { messages = mm[1]; continue; }
      if (msg && /^\s*\t\s+\t/.test(l)) { msg.push(l.replace(/^\s*\t\s+\t/, "")); continue; }
      if (msg && /^\s*\t[A-Za-z ]+:\s*\t/.test(l)) msg.push("\u0000");
    }
    if (msg) {
      const body = msg.slice(0, msg.indexOf("\u0000") >= 0 ? msg.indexOf("\u0000") : msg.length).join(" ");
      return `${body}${messages ? ` — ${messages}` : ""}`;
    }
    const p = ls.find((l) => /^panic:/.test(l.trim()));
    if (p) return p.trim();
  }
  const m = ls.map((l) => l.match(/^\s+[\w.-]+\.go:\d+: (.+)$/)).find((x) => x && x[1].trim());
  if (m) return m[1].trim();
  return skipped ? "skipped" : "test failed";
}

function parseGoJson(text) {
  const tests = new Map(); // "pkg TestName" -> { outcome, out[] }
  const pkgs = new Map(); // pkg -> { failed, out[] }
  for (const line of text.split(/\r?\n/)) {
    if (!line.startsWith("{")) continue;
    let ev;
    try { ev = JSON.parse(line); } catch { continue; }
    const pkg = ev.Package ?? ev.ImportPath;
    if (!pkg) continue;
    if (!pkgs.has(pkg)) pkgs.set(pkg, { failed: false, out: [] });
    if (!ev.Test) {
      if (ev.Output) pkgs.get(pkg).out.push(ev.Output);
      if (ev.Action === "fail") pkgs.get(pkg).failed = true;
      continue;
    }
    const top = ev.Test.split("/")[0];
    const key = `${pkg} ${top}`;
    if (!tests.has(key)) tests.set(key, { outcome: null, out: [] });
    const t = tests.get(key);
    if (ev.Action === "output") t.out.push(ev.Output);
    if (ev.Test === top && ["pass", "fail", "skip"].includes(ev.Action)) t.outcome = ev.Action;
  }
  return { tests, pkgs };
}

function goEntries(carriers, parsed, modulePath, engine) {
  const out = [];
  for (const c of carriers) {
    const pkg = `${modulePath}/${c.dir}`;
    const t = parsed.tests.get(`${pkg} ${c.func}`);
    const label = `${c.func}${engine ? ` [${engine}]` : ""}`;
    if (!t || !t.outcome) {
      const p = parsed.pkgs.get(pkg);
      const why = p?.out.map((l) => l.trim()).find((l) => l && !/^(FAIL|ok|PASS|\?)\b/.test(l)) ?? "did not run";
      out.push({ ids: c.ids, type: c.type, label, outcome: "fail", reason: `did not run: ${why}` });
      continue;
    }
    if (t.outcome === "pass") out.push({ ids: c.ids, type: c.type, label, outcome: "pass" });
    else if (t.outcome === "fail") out.push({ ids: c.ids, type: c.type, label, outcome: "fail", reason: goReason(t.out, false) });
    else {
      const r = goReason(t.out, true);
      out.push({ ids: c.ids, type: c.type, label, outcome: /^unimplemented/i.test(r) ? "unimplemented" : "skipped", reason: r });
    }
  }
  return out;
}

const stripAnsi = (s) => String(s ?? "").replace(/\u001b\[[0-9;]*m/g, "");

function condense(msg) {
  const ls = stripAnsi(msg).split(/\r?\n/).map((l) => l.trim()).filter(Boolean);
  if (!ls.length) return "failed";
  const extra = ls.slice(1).filter((l) => /^(Locator|Expected|Received|AssertionError|- Expected|\+ Received)/.test(l)).slice(0, 3);
  return [ls[0], ...extra].join("; ");
}

function vitestEntries(jsonPath, type, files) {
  const out = [];
  if (!fs.existsSync(jsonPath)) return { out, fatal: "vitest wrote no report" };
  const j = JSON.parse(fs.readFileSync(jsonPath, "utf8"));
  for (const f of j.testResults ?? []) {
    const fileRel = rel(f.name);
    if (!(f.assertionResults ?? []).length && f.status === "failed") {
      const ids = files.find((x) => x.file === fileRel)?.ids ?? [];
      out.push({ ids, type, label: fileRel, outcome: "fail", reason: `file failed to load: ${condense(f.message)}` });
      continue;
    }
    for (const a of f.assertionResults ?? []) {
      const name = a.fullName || [...(a.ancestorTitles ?? []), a.title].join(" > ");
      const ids = [...new Set([...name.matchAll(tagRe())].map((m) => m[1]))];
      if (!ids.length) continue;
      const outcome = a.status === "passed" ? "pass" : a.status === "failed" ? "fail" : a.status === "todo" ? "unimplemented" : "skipped";
      out.push({ ids, type, label: a.title, outcome, reason: outcome === "fail" ? condense((a.failureMessages ?? [])[0]) : outcome === "unimplemented" ? "test.todo" : "" });
    }
  }
  return { out };
}

function playwrightEntries(jsonPath) {
  const out = [];
  if (!fs.existsSync(jsonPath)) return { out, fatal: "playwright wrote no report (did the servers start? see .acceptance/<run>/e2e-server/server.log)" };
  const j = JSON.parse(fs.readFileSync(jsonPath, "utf8"));
  const visit = (suite, titles) => {
    const here = suite.title && !/\.ts$/.test(suite.title) ? [...titles, suite.title] : titles;
    for (const spec of suite.specs ?? []) {
      // The JSON reporter lists tags WITHOUT their "@" ("POS-3"); put it back so one regex reads titles and tags.
      const tags = (spec.tags ?? []).map((t) => (t.startsWith("@") ? t : `@${t}`));
      const hay = [...here, spec.title, ...tags].join(" ");
      const ids = [...new Set([...hay.matchAll(tagRe())].map((m) => m[1]))];
      if (!ids.length) continue;
      for (const t of spec.tests ?? []) {
        const label = `${spec.file}:${spec.line}`;
        const last = (t.results ?? []).at(-1);
        if (t.status === "expected" || t.status === "flaky") out.push({ ids, type: "e2e_test", label, outcome: "pass" });
        else if (t.status === "unexpected") out.push({ ids, type: "e2e_test", label, outcome: "fail", reason: condense(last?.error?.message ?? last?.errors?.[0]?.message) });
        else {
          const ann = (t.annotations ?? []).find((a) => a.type === "fixme" || a.type === "skip");
          if (ann?.type === "fixme") out.push({ ids, type: "e2e_test", label, outcome: "unimplemented", reason: ann.description || "test.fixme" });
          else if (ann) out.push({ ids, type: "e2e_test", label, outcome: "skipped", reason: ann.description || "test.skip" });
          else out.push({ ids, type: "e2e_test", label, outcome: "fail", reason: "did not run: a setup step failed or the run was aborted" });
        }
      }
    }
    for (const s of suite.suites ?? []) visit(s, here);
  };
  for (const s of j.suites ?? []) visit(s, []);
  const fatal = (j.errors ?? []).map((e) => condense(e.message)).join("; ");
  return { out, fatal: fatal || null };
}

// ---------------------------------------------------------------- environments

function stamp(d = new Date()) {
  const p = (n) => String(n).padStart(2, "0");
  return `${d.getFullYear()}${p(d.getMonth() + 1)}${p(d.getDate())}-${p(d.getHours())}${p(d.getMinutes())}${p(d.getSeconds())}`;
}

function localTime(d = new Date()) {
  const p = (n) => String(n).padStart(2, "0");
  const off = -d.getTimezoneOffset();
  const sign = off >= 0 ? "+" : "-";
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())} ${p(d.getHours())}:${p(d.getMinutes())} (UTC${sign}${p(Math.floor(Math.abs(off) / 60))}:${p(Math.abs(off) % 60)})`;
}

const yamlPath = (p) => JSON.stringify(p.split(path.sep).join("/"));

function writeServerConfig(dir, port) {
  fs.mkdirSync(dir, { recursive: true });
  const cfg = path.join(dir, "config.yaml");
  fs.writeFileSync(cfg, [
    "# GENERATED by scripts/acceptance/run.mjs — throwaway acceptance server, never a real shop.",
    'cloudflare_tunnel_token: ""',
    "server:", "  host: 127.0.0.1", `  port: ${port}`,
    "database:", "  driver: sqlite", `  path: ${yamlPath(path.join(dir, "justmart.db"))}`, "  auto_migrate: true",
    "auth:", `  jwt_secret: acceptance-${Math.random().toString(36).slice(2)}${Math.random().toString(36).slice(2)}`,
    "  access_token_ttl: 1h", "  refresh_token_ttl: 720h",
    "bootstrap:", "  owner_email: owner@acceptance.local", "  owner_password: acceptance-owner-1",
    "printer:", "  enabled: false",
    "connector:", "  mode: tcp",
    "backup:", `  directory: ${yamlPath(path.join(dir, "backups"))}`,
    "events:", `  dir: ${yamlPath(path.join(dir, "events"))}`,
    "update:", "  disabled: true", "",
  ].join("\n"));
  return cfg;
}

// Why a vite build is out of date, or "" when it is current. Same rule as the Go
// harness (backend/e2e/browser spaDist): the build's index.html is older than a
// source file (src/, public/, index.html, the vite/ts/package config; stories and
// unit tests are not in the bundle, so they don't count).
function spaStaleness(dist, index = "index.html") {
  const built = path.join(dist, index);
  if (!fs.existsSync(built)) return "no build yet";
  const builtAt = fs.statSync(built).mtimeMs;
  const app = path.dirname(dist);
  let newest = 0;
  let newestFile = "";
  const see = (p) => {
    const t = fs.statSync(p).mtimeMs;
    if (t > newest) { newest = t; newestFile = p; }
  };
  for (const n of ["index.html", "vite.config.ts", "package.json", "package-lock.json", "tsconfig.json"]) {
    const p = path.join(app, n);
    if (fs.existsSync(p)) see(p);
  }
  const visit = (dir) => {
    if (!fs.existsSync(dir)) return;
    for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
      const p = path.join(dir, e.name);
      if (e.isDirectory()) visit(p);
      else if (!/\.stories\.|\.test\./.test(e.name)) see(p);
    }
  };
  visit(path.join(app, "src"));
  visit(path.join(app, "public"));
  // frontend_v2 also bundles the old frontend's generated clients (@gen) and
  // translations (locales/): the same extra dirs as the Go harness's buildV2.
  if (path.basename(app) === "frontend_v2") {
    visit(path.join(ROOT, "frontend", "src", "gen"));
    visit(path.join(ROOT, "frontend", "src", "locales"));
  }
  // The manual reads its content model from scripts/ and the app's glossary
  // from the shared locales (same extra dirs as the Go harness's buildManual).
  if (path.basename(app) === "user_manual") {
    visit(path.join(app, "scripts"));
    visit(path.join(ROOT, "frontend", "src", "locales"));
  }
  return newest > builtAt ? `older than ${rel(newestFile)}` : "";
}

function pruneRuns(keep) {
  if (!fs.existsSync(RUNS)) return;
  const dirs = fs.readdirSync(RUNS).filter((d) => d.startsWith("run-")).sort();
  for (const d of dirs.slice(0, Math.max(0, dirs.length - keep))) fs.rmSync(path.join(RUNS, d), { recursive: true, force: true });
}

function git(args) {
  const r = spawnSync("git", ["-C", ROOT, ...args], { encoding: "utf8" });
  return r.status === 0 ? r.stdout.trim() : "";
}

const ORDER = ["verified", "error", "unimplemented", "not_tested"];

function writeIndex(docs, rows, problems, lastRun, baseLine) {
  const count = (rs, s) => rs.filter((r) => r.status === s).length;
  const idx = [
    "# Acceptance report", "",
    "> Generated by `make acceptance`; do not edit by hand. The scenarios live in the `<context>/*.md` files next to",
    "> this one, the rules in [README.md](README.md).", "",
    lastRun, "",
    baseLine, "",
    `| File | ${ORDER.map((s) => `${STATUS[s]} ${s}`).join(" | ")} | Total |`,
    `|---|${ORDER.map(() => "---").join("|")}|---|`,
    ...docs.filter((d) => d.rows.length).map((d) => {
      const c = rel(d.file, DOCS);
      return `| [${c.replace(/\.md$/, "")}](${c}) | ${ORDER.map((s) => count(d.rows, s)).join(" | ")} | ${d.rows.length} |`;
    }),
    `| **Total** | ${ORDER.map((s) => `**${count(rows, s)}**`).join(" | ")} | **${rows.length}** |`,
    "",
  ];
  const problemsBlock = problems.length ? ["## Problems in the docs", "", ...problems.map((p) => `- ${mdEscape(p)}`), ""] : [];
  fs.writeFileSync(path.join(DOCS, "index.md"), [...idx, ...problemsBlock].join("\n"));
}

// ---------------------------------------------------------------- main

async function main() {
  const opt = parseArgs(process.argv.slice(2));
  const docs = loadDocs();
  const rows = docs.flatMap((d) => d.rows);
  const tests = scanTests();
  const problems = [];

  // Validate the docs.
  const seen = new Map();
  for (const r of rows) {
    const where = `${r.context}.md ${r.id || "(no id)"}`;
    if (!ID_RE.test(r.id)) problems.push(`${where}: Id must look like PREFIX-1 (capitals, dash, number)`);
    if (seen.has(r.id)) problems.push(`${where}: duplicate Id (also in ${seen.get(r.id)}.md)`);
    seen.set(r.id, r.context);
    if (!r.type) problems.push(`${where}: Test Type "${r.rawType}" is not one of ${Object.keys(TYPES).join(", ")}`);
    if (!r.status) problems.push(`${where}: Status "${r.rawStatus}" is not one of ${Object.keys(STATUS).join(", ")}`);
  }
  for (const t of tests) for (const id of t.ids) if (!seen.has(id)) problems.push(`${carrierLabel(t)} carries ${id}, which no acceptance row has`);

  // Selection.
  const matches = (r) => !opt.only.length || opt.only.some((o) => o === r.id || r.id.startsWith(`${o}-`) || r.context === o || r.context.startsWith(`${o}/`));
  const selected = rows.filter((r) => r.type && matches(r) && (!opt.types || opt.types.includes(r.type)));
  const carriersOf = (r) => tests.filter((t) => t.ids.includes(r.id));

  if (opt.dryRun) {
    for (const d of docs) {
      console.log(`\n${rel(d.file)}`);
      for (const r of d.rows.filter((x) => selected.includes(x))) {
        const cs = carriersOf(r);
        const same = cs.filter((c) => c.type === r.type);
        const note = !cs.length ? "  ← no test carries this Id" : !same.length ? `  ← tagged test is ${cs[0].type}, row says ${r.type}` : "";
        console.log(`  ${STATUS[r.status] ?? "?"} ${r.id.padEnd(12)} ${(r.type ?? "?").padEnd(16)} ${same.map(carrierLabel).join(", ") || "-"}${note}`);
      }
    }
    if (problems.length) console.log(`\nProblems:\n  - ${problems.join("\n  - ")}`);
    console.log(`\n${selected.length} row(s) selected, ${tests.length} tagged test location(s). Nothing was run.`);
    process.exit(problems.length ? 1 : 0);
  }
  if (problems.length) console.log(`Problems in the acceptance docs:\n  - ${problems.join("\n  - ")}`);
  if (opt.reportOnly) {
    // Keep the last run's header lines; only the table and problems change.
    const old = fs.existsSync(path.join(DOCS, "index.md")) ? fs.readFileSync(path.join(DOCS, "index.md"), "utf8") : "";
    const keep = (prefix) => old.split(/\r?\n/).find((l) => l.startsWith(prefix));
    writeIndex(docs, rows, problems, keep("**Last run:**") ?? "**Last run:** never", keep("**Base suites**") ?? "**Base suites** (tests outside the acceptance list): not run yet");
    console.log("index.md rebuilt from the rows; nothing was run.");
    process.exit(0);
  }

  fs.mkdirSync(RUNS, { recursive: true });
  pruneRuns(2);
  const runDir = path.join(RUNS, `run-${stamp()}`);
  fs.mkdirSync(runDir, { recursive: true });
  console.log(`run folder: ${rel(runDir)}`);
  const modulePath = fs.readFileSync(path.join(BACKEND, "go.mod"), "utf8").match(/^module\s+(\S+)/m)[1];
  const goAll = tests.filter((t) => t.kind === "go");
  const goSkip = (type) => {
    const fns = [...new Set(goAll.filter((t) => t.type === type).map((t) => t.func))];
    return fns.length ? ["-skip", `^(${alt(fns)})$`] : [];
  };

  // ---- 1. base suites (everything that is NOT an acceptance test)
  const base = [];
  if (opt.base) {
    const steps = [
      ["go migration guards", "go", ["-C", BACKEND, "test", ...GO_MIGRATION_PKGS, "-count=1"], {}],
      ["go unit (SQLite)", "go", ["-C", BACKEND, "test", ...GO_UNIT_PKGS, "-count=1", ...goSkip("unit_test")], {}],
      ...(opt.postgres ? [["go unit (Postgres)", "go", ["-C", BACKEND, "test", ...GO_UNIT_PG_PKGS, "-count=1", "-p", "1", "-parallel", "4", ...goSkip("unit_test")], { JUSTMART_TEST_DB_DRIVER: "postgres" }]] : []),
      ["web unit (vitest)", process.execPath, [VITEST, "--project=unit", "--run", "-t", `^(?!.*${ANY_TAG})`], { cwd: FRONTEND }],
      ...(hasV2() ? [["frontend_v2 unit (vitest)", process.execPath, [VITEST_V2, "--run", "-t", `^(?!.*${ANY_TAG})`], { cwd: FRONTEND_V2 }]] : []),
      ...(hasManual() ? [["user_manual unit (vitest)", process.execPath, [VITEST_MANUAL, "--run", "-t", `^(?!.*${ANY_TAG})`], { cwd: MANUAL }]] : []),
      ...(opt.stories ? [["storybook stories", process.execPath, [VITEST, "--project=storybook", "--run", "--no-file-parallelism", "--testTimeout=60000", "-t", `^(?!.*${ANY_TAG})`], { cwd: FRONTEND }]] : []),
    ];
    for (const [label, cmd, args, extra] of steps) {
      const { cwd, ...env } = extra;
      const r = await run(cmd, args, { cwd: cwd ?? ROOT, env, label });
      base.push({ label, ok: r.code === 0 });
    }
  }

  // ---- 2. acceptance tests, per test type
  const entries = [];
  const fatal = {}; // type -> message that fails every selected row of that type
  const want = (type) => selected.some((r) => r.type === type);
  const selIds = (type) => selected.filter((r) => r.type === type).map((r) => r.id);
  const goCarriers = (type) => goAll.filter((t) => t.type === type && t.ids.some((id) => selIds(type).includes(id)));
  const goPkgs = (cs) => [...new Set(cs.map((c) => `./${c.dir}`))];
  const goRun = (cs) => ["-run", `^(${alt([...new Set(cs.map((c) => c.func))])})$`];
  const tsFiles = (kind, type) => tests.filter((t) => t.kind === kind && t.ids.some((id) => selIds(type).includes(id)));
  const idGrep = (type) => `@(${alt(selIds(type))})(?![0-9])`;

  if (want("unit_test")) {
    const cs = goCarriers("unit_test");
    if (cs.length) {
      const r = await run("go", ["-C", BACKEND, "test", "-json", "-count=1", ...goRun(cs), ...goPkgs(cs)], { capture: true, label: "acceptance: go unit (SQLite)" });
      entries.push(...goEntries(cs, parseGoJson(r.out), modulePath, opt.postgres ? "sqlite" : ""));
      if (opt.postgres) {
        const p = await run("go", ["-C", BACKEND, "test", "-json", "-count=1", "-p", "1", ...goRun(cs), ...goPkgs(cs)], { capture: true, env: { JUSTMART_TEST_DB_DRIVER: "postgres" }, label: "acceptance: go unit (Postgres)" });
        entries.push(...goEntries(cs, parseGoJson(p.out), modulePath, "postgres"));
      }
    }
    const vf = tsFiles("vitest-unit", "unit_test");
    if (vf.length) {
      const out = path.join(runDir, "vitest-unit.json");
      await run(process.execPath, [VITEST, "--project=unit", "--run", "-t", idGrep("unit_test"), "--reporter=default", "--reporter=json", `--outputFile.json=${out}`, ...vf.map((f) => rel(path.join(ROOT, f.file), FRONTEND))], { cwd: FRONTEND, label: "acceptance: web unit (vitest)" });
      const v = vitestEntries(out, "unit_test", vf);
      entries.push(...v.out);
    }
    const v2 = tsFiles("vitest-v2", "unit_test");
    if (v2.length && hasV2()) {
      const out = path.join(runDir, "vitest-frontend_v2.json");
      await run(process.execPath, [VITEST_V2, "--run", "-t", idGrep("unit_test"), "--reporter=default", "--reporter=json", `--outputFile.json=${out}`, ...v2.map((f) => rel(path.join(ROOT, f.file), FRONTEND_V2))], { cwd: FRONTEND_V2, label: "acceptance: frontend_v2 unit (vitest)" });
      entries.push(...vitestEntries(out, "unit_test", v2).out);
    }
    const um = tsFiles("vitest-manual", "unit_test");
    if (um.length && hasManual()) {
      const out = path.join(runDir, "vitest-user_manual.json");
      await run(process.execPath, [VITEST_MANUAL, "--run", "-t", idGrep("unit_test"), "--reporter=default", "--reporter=json", `--outputFile.json=${out}`, ...um.map((f) => rel(path.join(ROOT, f.file), MANUAL))], { cwd: MANUAL, label: "acceptance: user_manual unit (vitest)" });
      entries.push(...vitestEntries(out, "unit_test", um).out);
    }
  }

  if (want("component_test")) {
    const vf = tsFiles("vitest-story", "component_test");
    if (vf.length) {
      const out = path.join(runDir, "vitest-stories.json");
      await run(process.execPath, [VITEST, "--project=storybook", "--run", "--no-file-parallelism", "--testTimeout=60000", "-t", idGrep("component_test"), "--reporter=default", "--reporter=json", `--outputFile.json=${out}`, ...vf.map((f) => rel(path.join(ROOT, f.file), FRONTEND))], { cwd: FRONTEND, label: "acceptance: storybook component tests" });
      const v = vitestEntries(out, "component_test", vf);
      entries.push(...v.out);
      if (v.fatal) fatal.component_test = v.fatal;
    }
  }

  if (want("integration_test")) {
    const cs = goCarriers("integration_test");
    if (cs.length) {
      const dir = path.join(runDir, "integration");
      const cfg = writeServerConfig(dir, 18081);
      const r = await run("go", ["-C", BACKEND, "test", "-json", "-count=1", ...goRun(cs), ...goPkgs(cs)], {
        capture: true, label: "acceptance: go integration (backend/e2e, fresh SQLite)",
        env: {
          JUSTMART_CONFIG: cfg, JUSTMART_DB_DRIVER: "sqlite", JUSTMART_DB_PATH: path.join(dir, "justmart.db"),
          JUSTMART_EVENTS_DIR: path.join(dir, "events"), JUSTMART_BACKUP_DIR: path.join(dir, "backups"),
          JUSTMART_CLOUDFLARE_TUNNEL_TOKEN: "off", JUSTMART_UPDATE_DISABLED: "true",
        },
      });
      entries.push(...goEntries(cs, parseGoJson(r.out), modulePath, ""));
    }
  }

  if (want("e2e_test")) {
    const cs = goCarriers("e2e_test");
    if (cs.length) {
      // The Go browser tests serve vite builds from disk (no dev server): the old
      // SPA (NewShop(t)), frontend_v2 (NewShop(t, V2())) and the old SPA as a
      // release ships it under /lama (NewShop(t, Shipped(...)): built with
      // --base=/lama/ into frontend/dist-lama). Rebuild each one whose source is
      // newer; the harness refuses a stale build anyway.
      const builds = [["JUSTMART_E2E_DIST", process.env.JUSTMART_E2E_DIST || "frontend/dist"]];
      if (hasV2()) builds.push(["JUSTMART_E2E_DIST_V2", process.env.JUSTMART_E2E_DIST_V2 || "frontend_v2/dist"]);
      if (fs.existsSync(path.join(BACKEND, "internal", "web", "dist_lama"))) {
        builds.push(["JUSTMART_E2E_DIST_LAMA", process.env.JUSTMART_E2E_DIST_LAMA || "frontend/dist-lama", "/lama/"]);
      }
      // The user manual (NewShop(t, WithManual())): both variants into
      // user_manual/dist by its own build script.
      if (hasManual()) builds.push(["JUSTMART_E2E_DIST_MANUAL", process.env.JUSTMART_E2E_DIST_MANUAL || "user_manual/dist", "", "toko/index.html", "scripts/build.mjs"]);
      const distEnv = {};
      let buildOk = true;
      for (const [envName, distRel, base, index, script] of builds) {
        const dist = path.resolve(ROOT, distRel);
        distEnv[envName] = dist;
        const stale = spaStaleness(dist, index);
        if (!stale || !buildOk) continue;
        console.log(`\nSPA build ${rel(dist)}: ${stale}; rebuilding it.`);
        const appDir = path.dirname(dist);
        const vite = path.join(appDir, "node_modules", "vite", "bin", "vite.js");
        const baseArgs = base ? ["--base", base] : [];
        const args = script ? [path.join(appDir, script)] : [vite, "build", ...baseArgs, "--outDir", dist, "--emptyOutDir"];
        const b = await run(process.execPath, args, { cwd: appDir, label: `${script ? "node " + script : "vite build"} (${rel(dist)})` });
        buildOk = b.code === 0;
        if (!buildOk) fatal.e2e_test = `vite build of ${rel(appDir)} failed (exit ${b.code})`;
      }
      if (buildOk) {
        const r = await run("go", ["-C", BACKEND, "test", "-json", "-count=1", ...goRun(cs), ...goPkgs(cs)], {
          capture: true, label: "acceptance: go e2e (san_e2e browser, throwaway shop per test)",
          env: { SAN_E2E_ARTIFACTS: path.join(runDir, "e2e-artifacts"), ...distEnv },
        });
        entries.push(...goEntries(cs, parseGoJson(r.out), modulePath, ""));
      }
    }
  }

  // Rows still tagged in a Playwright spec (frontend/tests/e2e) run there.
  if (want("e2e_test") && tsFiles("playwright", "e2e_test").length) {
    const r = await run(process.execPath, [PLAYWRIGHT, "test", "-c", "playwright.acceptance.config.ts"], {
      cwd: FRONTEND, label: "acceptance: playwright e2e (throwaway server)",
      env: { JUSTMART_ACCEPTANCE_DIR: runDir, JUSTMART_ACCEPTANCE_GREP: idGrep("e2e_test") },
    });
    const p = playwrightEntries(path.join(runDir, "playwright.json"));
    entries.push(...p.out);
    if (p.fatal && !p.out.length) fatal.e2e_test = p.fatal;
    else if (p.fatal) console.log(`playwright reported: ${p.fatal}`);
    if (r.code !== 0 && !p.out.length && !fatal.e2e_test) fatal.e2e_test = `playwright exited ${r.code} before any test ran`;
  }

  // ---- 3. decide each selected row and write it back
  const changed = new Set();
  for (const r of selected) {
    const mine = entries.filter((e) => e.ids.includes(r.id) && e.type === r.type);
    const cs = carriersOf(r);
    let status;
    let reason = "";
    if (fatal[r.type] && !mine.length && cs.some((c) => c.type === r.type)) {
      status = "error"; reason = fatal[r.type];
    } else if (!mine.length) {
      const other = cs.find((c) => c.type !== r.type);
      if (r.status === "unimplemented" && !cs.length) { status = "unimplemented"; reason = r.reason; }
      else if (other) { status = "not_tested"; reason = `tagged test is ${other.type} (${carrierLabel(other)}), row says ${r.type}`; }
      else if (cs.length) { status = "not_tested"; reason = `no test named with @${r.id} ran in ${cs.map(carrierLabel).join(", ")}`; }
      else { status = "not_tested"; reason = `no test carries ${r.id} yet`; }
    } else {
      const fail = mine.filter((e) => e.outcome === "fail");
      const unimpl = mine.filter((e) => e.outcome === "unimplemented");
      const pass = mine.filter((e) => e.outcome === "pass");
      if (fail.length) { status = "error"; reason = `${fail[0].reason} (${fail[0].label})${fail.length > 1 ? ` +${fail.length - 1} more` : ""}`; }
      else if (unimpl.length) { status = "unimplemented"; reason = `${unimpl[0].reason} (${unimpl[0].label})`; }
      else if (pass.length === mine.length) { status = "verified"; }
      else { status = "not_tested"; const s = mine.find((e) => e.outcome === "skipped"); reason = `skipped: ${s.reason} (${s.label})`; }
    }
    if (reason.length > 260) reason = `${reason.slice(0, 257)}...`;
    setCell(r, "status", `${STATUS[status]} ${status}`);
    setCell(r, "type", `${TYPES[r.type]} ${r.type}`);
    setCell(r, "reason", mdEscape(reason));
    r.status = status;
    changed.add(r.file);
  }
  for (const d of docs) if (changed.has(d.file)) writeDoc(d);

  // ---- index.md
  const branch = git(["rev-parse", "--abbrev-ref", "HEAD"]);
  const sha = git(["rev-parse", "--short", "HEAD"]);
  const dirty = git(["status", "--porcelain"]) ? " + uncommitted changes" : "";
  writeIndex(docs, rows, problems,
    `**Last run:** ${localTime()} · \`${branch}\` @ \`${sha}\`${dirty} · ${opt.only.length ? `only \`${opt.only.join(",")}\`` : "all rows"}${opt.types ? ` · types \`${opt.types.join(",")}\`` : ""} · engines: SQLite${opt.postgres ? " + Postgres" : ""}`,
    `**Base suites** (tests outside the acceptance list): ${base.length ? base.map((b) => `${b.ok ? "🟢" : "🔴"} ${b.label}`).join(" · ") : "not run this time (\`--skip-base\`)"}`);
  const count = (rs, s) => rs.filter((r) => r.status === s).length;
  const order = ORDER;

  // ---- console summary
  console.log("\n================ acceptance ================");
  for (const b of base) console.log(`base  ${b.ok ? "🟢" : "🔴"} ${b.label}`);
  for (const r of selected) console.log(`${STATUS[r.status]} ${r.id.padEnd(12)} ${r.type.padEnd(16)} ${r.name.slice(0, 60)}${r.status === "error" ? `\n      ↳ ${r.cells[r.col.reason]?.trim()}` : ""}`);
  console.log(`\n${order.map((s) => `${count(selected, s)} ${s}`).join(" · ")}  — report: docs/acceptances/index.md`);
  const bad = base.some((b) => !b.ok) || selected.some((r) => r.status === "error");
  process.exit(bad ? 1 : 0);
}

main().catch((e) => {
  console.error(e);
  process.exit(2);
});
