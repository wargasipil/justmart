import type { ChoiceItem } from "./ChoiceSelect";

// groupEchoes lists the choices that repeat their own group heading: a label
// equal to the heading, or one starting with "<heading> ›". ChoiceSelect
// draws `group` as a heading above its choices, so an echo reads as the same
// thing shown twice (card P9: a client saw every category group twice).
// Empty = the list is fine.
export function groupEchoes(items: readonly ChoiceItem[]): string[] {
  const out: string[] = [];
  for (const it of items) {
    if (it.group === undefined) continue;
    const head = it.group.trim();
    const label = it.label.trim();
    if (label === head || label.startsWith(`${head} ›`)) out.push(`${head}: ${label}`);
  }
  return out;
}
