import type { DetailTab, DetailTabGroup, DetailTabTree } from "@wargasipil/san-ui-kit";

// The product page's tabs at half width (split view): the rail's tree folded
// into one short row. A lone top-level tab (Ringkasan) stays a plain tab; a
// group (Harga, Stok, Riwayat, Lainnya) becomes one button that opens a small
// menu of its tabs. The active group reads "Stok · Batch", and a tab that
// needs action (expiring lots) puts its dot on its group.
export interface TabGroup {
  key: string;
  // label: the group's own name ("Stok"), or the lone tab's.
  label: string;
  // tab: set for a lone top-level tab (no menu).
  tab?: DetailTab;
  // tabs: the group's tabs (empty for a lone tab).
  tabs: DetailTab[];
  active: boolean;
  // title: what the button shows: "Stok · Batch" while one of its tabs is open.
  title: string;
  needsAction: boolean;
}

const isGroup = (n: DetailTab | DetailTabGroup): n is DetailTabGroup => "tabs" in n;

export function tabGroups(tree: DetailTabTree, value: string): TabGroup[] {
  return tree.flatMap((node, i): TabGroup[] => {
    if (!isGroup(node)) {
      const tab = node;
      return [{ key: tab.value, label: tab.label, tab, tabs: [], active: tab.value === value, title: tab.label, needsAction: !!tab.needsAction }];
    }
    const tabs = [...node.tabs];
    if (tabs.length === 0) return [];
    const open = tabs.find((t) => t.value === value);
    return [
      {
        key: `group-${i}`,
        label: node.label,
        tabs,
        active: !!open,
        title: open ? `${node.label} · ${open.label}` : node.label,
        needsAction: tabs.some((t) => t.needsAction),
      },
    ];
  });
}
