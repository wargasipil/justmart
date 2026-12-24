// make-icons renders every Justmart app-icon file from the two source drawings
// in this folder (justmart-icon.svg = FULL, 48 px and up; justmart-icon-small.svg
// = SMALL, 32 px and below) and writes them where the builds pick them up. The
// outputs are committed, so no build needs this tool: run it only after changing
// a drawing (`make icons`, which also re-makes the Windows .syso files).
//
// PNGs are rendered by resvg (@resvg/resvg-js, a devDependency of frontend_v2,
// so run `npm ci` in frontend_v2 first). The .ico is the plain ICO container
// around those PNG frames (PNG frames are valid in .ico since Windows Vista).
import { copyFileSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const here = dirname(fileURLToPath(import.meta.url));
const repo = join(here, "..");
const { Resvg } = createRequire(join(repo, "frontend_v2", "package.json"))("@resvg/resvg-js");

const FULL = readFileSync(join(here, "justmart-icon.svg"), "utf8");
const SMALL = readFileSync(join(here, "justmart-icon-small.svg"), "utf8");
// The drawing a size uses: the full one turns muddy at 32 px and below.
const drawingFor = (size) => (size <= 32 ? SMALL : FULL);

function render(size) {
  return new Resvg(drawingFor(size), { fitTo: { mode: "width", value: size }, background: "rgba(0,0,0,0)" }).render().asPng();
}

// ico packs PNG frames into one .ico (ICONDIR + one ICONDIRENTRY per frame).
function ico(frames) {
  const head = Buffer.alloc(6 + 16 * frames.length);
  head.writeUInt16LE(0, 0); // reserved
  head.writeUInt16LE(1, 2); // type 1 = icon
  head.writeUInt16LE(frames.length, 4);
  let offset = head.length;
  frames.forEach(({ size, png }, i) => {
    const at = 6 + 16 * i;
    head.writeUInt8(size >= 256 ? 0 : size, at); // width (0 = 256)
    head.writeUInt8(size >= 256 ? 0 : size, at + 1); // height
    head.writeUInt8(0, at + 2); // palette colours
    head.writeUInt8(0, at + 3); // reserved
    head.writeUInt16LE(1, at + 4); // colour planes
    head.writeUInt16LE(32, at + 6); // bits per pixel
    head.writeUInt32LE(png.length, at + 8);
    head.writeUInt32LE(offset, at + 12);
    offset += png.length;
  });
  return Buffer.concat([head, ...frames.map((f) => f.png)]);
}

const write = (path, data) => {
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, data);
  console.log("wrote", path.slice(repo.length + 1).replaceAll("\\", "/"));
};

// branding/png: every size, for docs, stores and anything else that wants one.
const SIZES = [16, 24, 32, 48, 64, 128, 180, 192, 256, 512];
const png = Object.fromEntries(SIZES.map((s) => [s, render(s)]));
for (const s of SIZES) write(join(here, "png", `justmart-${s}.png`), png[s]);

// Windows: justmart.exe, the connector, the installer (SetupIconFile).
write(join(here, "justmart.ico"), ico([16, 24, 32, 48, 64, 128, 256].map((size) => ({ size, png: png[size] }))));

// frontend_v2 (served at /): tab icons, phone home screen, the in-app logo.
const v2 = join(repo, "frontend_v2", "public");
write(join(v2, "favicon.svg"), SMALL);
write(join(v2, "app-icon.svg"), FULL);
write(join(v2, "favicon-16.png"), png[16]);
write(join(v2, "favicon-32.png"), png[32]);
// iOS rounds the home-screen icon itself and paints transparent corners
// black, so the apple-touch icon is the full drawing on a square tile.
const square = FULL.replace('rx="28"', 'rx="0"');
if (square === FULL) throw new Error("justmart-icon.svg: the tile's rx=\"28\" not found");
write(join(v2, "apple-touch-icon.png"), new Resvg(square, { fitTo: { mode: "width", value: 180 } }).render().asPng());
write(join(v2, "icon-192.png"), png[192]);
write(join(v2, "icon-512.png"), png[512]);
write(
  join(v2, "manifest.webmanifest"),
  JSON.stringify(
    {
      name: "Justmart",
      short_name: "Justmart",
      start_url: "/",
      display: "browser",
      theme_color: "#4F46E5",
      background_color: "#FFFFFF",
      icons: [
        { src: "/icon-192.png", sizes: "192x192", type: "image/png" },
        { src: "/icon-512.png", sizes: "512x512", type: "image/png" },
      ],
    },
    null,
    2,
  ) + "\n",
);

// The user manual (/manual/<type>/): the same tab icon.
const manual = join(repo, "user_manual", "public");
write(join(manual, "favicon.svg"), SMALL);
copyFileSync(join(v2, "favicon-32.png"), join(manual, "favicon-32.png"));
console.log("wrote user_manual/public/favicon-32.png");
