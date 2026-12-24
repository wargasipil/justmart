import { useEffect, useRef } from "react";

export interface SplitKeys {
  // on: the split view is open.
  on: boolean;
  // ids: the rows of the page shown, in order.
  ids: readonly string[];
  current: string;
  move(id: string): void;
  full(): void;
  close(): void;
}

// A key typed into a field, a picker, a menu or a dialog belongs to it.
function ownedElsewhere(target: EventTarget | null): boolean {
  const el = target instanceof Element ? target : null;
  if (!el) return false;
  if (el.closest("input, textarea, select, [contenteditable=''], [contenteditable='true']")) return true;
  if (el.closest("[role=dialog], [role=alertdialog], [role=menu], [role=listbox], [role=combobox]")) return true;
  if (el.closest("[role=separator], [role=slider], [role=radiogroup], [role=tablist]")) return true;
  return false;
}

// Enter on a button or link presses it, as usual.
function pressable(target: EventTarget | null): boolean {
  const el = target instanceof Element ? target : null;
  return !!el?.closest("button, a, [role=button], [role=tab], [role=menuitem], [role=checkbox]");
}

// nextRow: the row Up (-1) / Down (+1) lands on; it stops at the page's first
// and last row (no jump to another page).
export function nextRow(ids: readonly string[], current: string, step: -1 | 1): string | null {
  const i = ids.indexOf(current);
  if (i < 0) return ids.length > 0 ? ids[step > 0 ? 0 : ids.length - 1] : null;
  const j = i + step;
  return j >= 0 && j < ids.length ? ids[j] : null;
}

// useSplitKeys: while the split view is open, Up / Down move to the previous
// / next row (the panel follows and keeps its tab), Enter opens the full
// page, Esc closes the panel. Never while a field, menu or dialog has focus,
// and never while a dialog is open over the page. It listens first (capture),
// so Up / Down on a closed menu button (a tab group just used) move the row
// instead of opening that menu again.
export function useSplitKeys(k: SplitKeys) {
  const ref = useRef(k);
  ref.current = k;
  useEffect(() => {
    if (!k.on) return;
    const onKey = (e: KeyboardEvent) => {
      const c = ref.current;
      if (e.altKey || e.ctrlKey || e.metaKey || e.shiftKey) return;
      if (ownedElsewhere(e.target)) return;
      if (document.querySelector("[role=dialog][data-state=open], [role=alertdialog][data-state=open]")) return;
      if (e.key === "ArrowDown" || e.key === "ArrowUp") {
        const id = nextRow(c.ids, c.current, e.key === "ArrowDown" ? 1 : -1);
        e.preventDefault();
        e.stopPropagation();
        if (id && id !== c.current) c.move(id);
      } else if (e.key === "Enter") {
        if (pressable(e.target)) return;
        e.preventDefault();
        c.full();
      } else if (e.key === "Escape") {
        e.preventDefault();
        c.close();
      }
    };
    window.addEventListener("keydown", onKey, true);
    return () => window.removeEventListener("keydown", onKey, true);
  }, [k.on]);
}
