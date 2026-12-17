
import { ArrowDownWideNarrowIcon, ArrowUpNarrowWideIcon } from 'lucide-react';
import { useWords } from '../words';
import { Sheet } from './Sheet';
import { SheetOption } from './SheetOption';

export interface SortSheetProps<K extends string> {
  open: boolean;
  onOpenChange(open: boolean): void;
  columns: readonly { key: K; header: string; numeric?: boolean }[];
  sort: { key: K; desc: boolean } | null;
  onSort(s: { key: K; desc: boolean }): void;
}

// SortSheet is the phone's sort choice: a row per column; a new column sorts
// numbers largest first and words A to Z, the column on flips its direction.
export function SortSheet<K extends string>({ open, onOpenChange, columns, sort, onSort }: SortSheetProps<K>) {
  const { t } = useWords();
  return (
    <Sheet title={t('ana.sortBy')} open={open} onOpenChange={onOpenChange} data-testid="sort-sheet">
      {columns.map((c) => {
        const on = sort?.key === c.key;
        const desc = on ? sort.desc : Boolean(c.numeric);
        const Icon = desc ? ArrowDownWideNarrowIcon : ArrowUpNarrowWideIcon;
        return (
          <SheetOption
            key={c.key}
            on={on}
            onClick={() => {
              onSort({ key: c.key, desc: on ? !sort.desc : Boolean(c.numeric) });
              if (!on) onOpenChange(false);
            }}
            end={on ? <Icon size={16} aria-label={t(desc ? 'ana.sortDesc' : 'ana.sortAsc')} /> : undefined}
            data-testid={`sort-${c.key}`}
          >
            {c.header}
          </SheetOption>
        );
      })}
    </Sheet>
  );
}
