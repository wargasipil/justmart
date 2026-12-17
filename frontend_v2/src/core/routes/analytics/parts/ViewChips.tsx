import { Button, HStack } from '@chakra-ui/react';

import { useWords } from '../words';
import { type View, views } from '../model/view';

// ViewChips are the three views on a phone, as round chips (the one on tinted brand).
export function ViewChips({ view, onView }: { view: View; onView(v: View): void }) {
  const { t } = useWords();
  return (
    <HStack gap="2" role="group" aria-label={t('ana.views')} data-testid="view-chips">
      {views.map((v) => {
        const on = v === view;
        return (
          <Button
            key={v}
            size="sm"
            rounded="full"
            aria-pressed={on}
            variant={on ? 'subtle' : 'outline'}
            colorPalette={on ? 'brand' : 'gray'}
            bg={on ? undefined : 'surface'}
            fontWeight={on ? 'semibold' : 'normal'}
            onClick={() => onView(v)}
            data-testid={`view-${v}`}
          >
            {t(`ana.view.${v}`)}
          </Button>
        );
      })}
    </HStack>
  );
}
