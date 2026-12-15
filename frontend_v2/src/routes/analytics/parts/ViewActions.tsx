import { HStack } from '@chakra-ui/react';
import type { AnalyticsState } from '../useAnalytics';
import { ModeSwitch } from './ModeSwitch';
import { MoreMenu, type MoreMenuProps } from './MoreMenu';

// ViewActions are the end of the toolbar: Chart / Table and "..." (Columns, Export CSV).
export function ViewActions({ s, more }: { s: AnalyticsState; more: MoreMenuProps }) {
  return (
    <HStack gap="2" ms="auto">
      <ModeSwitch mode={s.mode} onMode={s.setMode} />
      <MoreMenu {...more} />
    </HStack>
  );
}
