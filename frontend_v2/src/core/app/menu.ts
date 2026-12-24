import { createElement } from "react";
import type { MenuItem, MenuTree } from "@wargasipil/san-ui-kit";

import type { Role } from "@gen/auth_iface/v1/policy_pb";

import { hasRole } from "../lib/roles";
import { rolesOf } from "../pack/active";
import type { Pack } from "../pack/types";
import { pagesOf, type PageDef, type PageKey } from "./pages";

type T = (key: string) => string;

export interface MenuContext {
  role: Role | undefined;
  pack: Pack;
}

// canOpen is the role gate of a page: used by the menu (hide) and the router
// (no access page). Hide, never disable (kit guidelines, detail rule 8).
export function canOpen(page: PageDef, role: Role | undefined, pack: Pack): boolean {
  return hasRole(role, rolesOf(pack, page.roles));
}

export function pageLabel(page: PageDef, t: T): string {
  return t(page.labelKey);
}

function itemOf(page: PageDef, t: T, labelKey?: string): MenuItem {
  // value = href = the page's path, so the current page is found from the URL
  // and a menu link also works with a middle click.
  return {
    value: page.path,
    href: page.path,
    label: labelKey ? t(labelKey) : pageLabel(page, t),
    icon: createElement(page.icon),
  };
}

// buildMenu is the one menu tree for the sidebar and the phone drawer, for
// this role in this shop's pack (its layout, its pages). Pages the role cannot
// open are left out, and a parent left with no pages goes too.
export function buildMenu(t: T, ctx: MenuContext): MenuTree {
  const pages = pagesOf(ctx.pack);
  const shown = (key: PageKey) =>
    !!pages[key] &&
    canOpen(pages[key], ctx.role, ctx.pack) &&
    (pages[key].menuRoles === undefined || hasRole(ctx.role, rolesOf(ctx.pack, pages[key].menuRoles)));
  const groups = ctx.pack.menuLayout.map((nodes) => {
    const items: MenuItem[] = [];
    for (const node of nodes) {
      if ("page" in node) {
        if (shown(node.page)) items.push(itemOf(pages[node.page], t));
        continue;
      }
      const keys = node.pages.filter(shown);
      const home = node.home && pages[node.home] ? pages[node.home] : undefined;
      // A home group the role sees only the home page of is that page.
      if (home && keys.length === 1 && keys[0] === node.home) {
        items.push(itemOf(home, t));
        continue;
      }
      const children = keys.map((k) => itemOf(pages[k], t, k === node.home ? node.homeLabelKey : undefined));
      if (children.length > 0) {
        const label = home ? pageLabel(home, t) : t(node.labelKey);
        const icon = createElement(home ? home.icon : node.icon);
        items.push({ value: node.parent, label, icon, children });
      }
    }
    return { items };
  });
  return groups.filter((g) => g.items.length > 0);
}
