import { IconButton, Menu, Portal } from '@chakra-ui/react';
import { icons} from '@wargasipil/san-ui-kit';
import { DownloadIcon } from 'lucide-react';
import { useWords } from '../words';

export interface MoreMenuProps {
  // columns are the table's columns but the first (it always shows).
  columns: readonly { key: string; header: string }[];
  hidden: readonly string[];
  onToggle(key: string): void;
  onExport(): void;
}

// MoreMenu is the toolbar's "...": Columns (a tick per column the table
// shows; the menu stays open while ticking) and Export CSV.
export function MoreMenu({ columns, hidden, onToggle, onExport }: MoreMenuProps) {
  const { t } = useWords();
  return (
    <Menu.Root positioning={{ placement: 'bottom-end' }} closeOnSelect={false}>
      <Menu.Trigger asChild>
        <IconButton size="sm" variant="outline" bg="surface" aria-label={t('ana.more')} data-testid="more-menu">
          <icons.more />
        </IconButton>
      </Menu.Trigger>
      <Portal>
        <Menu.Positioner>
          <Menu.Content minW="52">
            <Menu.ItemGroup>
              <Menu.ItemGroupLabel>{t('ana.columns')}</Menu.ItemGroupLabel>
              {columns.map((c) => (
                <Menu.CheckboxItem
                  key={c.key}
                  value={c.key}
                  checked={!hidden.includes(c.key)}
                  onCheckedChange={() => onToggle(c.key)}
                  data-testid={`column-${c.key}`}
                >
                  {c.header}
                  <Menu.ItemIndicator />
                </Menu.CheckboxItem>
              ))}
            </Menu.ItemGroup>
            <Menu.Separator />
            <Menu.Item value="export" closeOnSelect onSelect={onExport} data-testid="export">
              <DownloadIcon />
              {t('ana.export')}
            </Menu.Item>
          </Menu.Content>
        </Menu.Positioner>
      </Portal>
    </Menu.Root>
  );
}
