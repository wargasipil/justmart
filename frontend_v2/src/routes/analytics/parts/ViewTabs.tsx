import { Tabs } from '@chakra-ui/react';

import { CalendarDaysIcon, PillIcon, UsersIcon } from 'lucide-react';
import { useWords } from '../words';
import { type View, views } from '../model/view';

const viewIcons = { daily: CalendarDaysIcon, products: PillIcon, users: UsersIcon } as const;

// ViewTabs are the three views under the title (Daily, Products, Users).
export function ViewTabs({ view, onView }: { view: View; onView(v: View): void }) {
  const { t } = useWords();
  return (
    <Tabs.Root value={view} onValueChange={({ value }) => onView(value as View)} variant="line" colorPalette="brand" mb="4">
      <Tabs.List aria-label={t('ana.views')}>
        {views.map((v) => {
          const Icon = viewIcons[v];
          return (
            <Tabs.Trigger key={v} value={v} data-testid={`view-${v}`}>
              <Icon size={16} aria-hidden />
              {t(`ana.view.${v}`)}
            </Tabs.Trigger>
          );
        })}
      </Tabs.List>
    </Tabs.Root>
  );
}
