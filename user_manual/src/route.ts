// Addresses of the manual. A build lives under its base (/manual/apotek/);
// a page is <base><slug>, the first page (Mulai) is the base itself, and a
// section is a #<heading id> on its page.

export function slugFromPath(pathname: string, base: string, home: string): string {
  const b = base.endsWith("/") ? base : `${base}/`;
  if (!pathname.startsWith(b)) return home;
  const rest = decodeURIComponent(pathname.slice(b.length)).replace(/\/+$/, "");
  return rest === "" || rest === "index.html" ? home : rest;
}

export function hrefOf(base: string, slug: string, home: string, anchor = ""): string {
  const b = base.endsWith("/") ? base : `${base}/`;
  const path = slug === home ? b : `${b}${slug}`;
  return anchor ? `${path}#${anchor}` : path;
}
