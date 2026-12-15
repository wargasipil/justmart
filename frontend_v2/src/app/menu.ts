import { createElement } from "react";
import type { MenuItem, MenuTree } from "@wargasipil/san-ui-kit";

import type { Role } from "@gen/auth_iface/v1/policy_pb";

import { hasRole } from "../lib/roles";
import { MENU_LAYOUT, PAGES, type PageDef, type PageKey } from "./pages";

type T = (key: string) => string;

export interface MenuContext {
  role: Role | undefined;
  isPharmacy: boolean;
}

// canOpen is the role gate of a page: used by the menu (hide) and the router
// (no access page). Hide, never disable (kit guidelines, detail rule 8).
export function canOpen(page: PageDef, role: Role | undefined): boolean {
  return hasRole(role, page.roles);
}

export function pageLabel(page: PageDef, t: T, isPharmacy: boolean): string {
  return t(isPharmacy && page.pharmacyLabelKey ? page.pharmacyLabelKey : page.labelKey);
}

function shown(key: PageKey, ctx: MenuContext): boolean {
  const page: PageDef = PAGES[key];
  return canOpen(page, ctx.role) && (!page.pharmacyOnly || ctx.isPharmacy);
}

function itemOf(key: PageKey, t: T, ctx: MenuContext): MenuItem {
  const page: PageDef = PAGES[key];
  const icon = ctx.isPharmacy && page.pharmacyIcon ? page.pharmacyIcon : page.icon;
  // value = href = the page's path, so the current page is found from the URL
  // and a menu link also works with a middle click.
  return { value: page.path, href: page.path, label: pageLabel(page, t, ctx.isPharmacy), icon: createElement(icon) };
}

// buildMenu is the one menu tree for the sidebar and the phone drawer, for
// this role in this business mode. Pages the role cannot open are left out,
// and a parent left with no pages goes too.
export function buildMenu(t: T, ctx: MenuContext): MenuTree {
  const groups = MENU_LAYOUT.map((nodes) => {
    const items: MenuItem[] = [];
    for (const node of nodes) {
      if ("page" in node) {
        if (shown(node.page, ctx)) items.push(itemOf(node.page, t, ctx));
        continue;
      }
      const children = node.pages.filter((k) => shown(k, ctx)).map((k) => itemOf(k, t, ctx));
      if (children.length > 0) {
        items.push({ value: node.parent, label: t(node.labelKey), icon: createElement(node.icon), children });
      }
    }
    return { items };
  });
  return groups.filter((g) => g.items.length > 0);
}
