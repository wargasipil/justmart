import { CloseButton, Drawer, Flex, Portal, Text } from '@chakra-ui/react';

import type { ReactNode } from 'react';
import { useWords } from '../words';

export interface SheetProps {
  title: string;
  open: boolean;
  onOpenChange(open: boolean): void;
  children: ReactNode;
  'data-testid'?: string;
}

// Sheet is a phone's bottom sheet: its title with a close button, then the
// choices; a tap outside or Escape closes it.
export function Sheet({ title, open, onOpenChange, children, ...rest }: SheetProps) {
  const { t } = useWords();
  return (
    <Drawer.Root open={open} onOpenChange={({ open: o }) => onOpenChange(o)} placement="bottom">
      <Portal>
        <Drawer.Backdrop />
        <Drawer.Positioner>
          <Drawer.Content roundedTop="xl" pb="calc(0.75rem + env(safe-area-inset-bottom))" {...rest}>
            <Flex align="center" px="4" h="12" borderBottomWidth="1px" borderColor="border" flexShrink={0}>
              <Drawer.Title asChild>
                <Text fontWeight="semibold">{title}</Text>
              </Drawer.Title>
              <Drawer.CloseTrigger asChild position="static" ms="auto">
                <CloseButton size="sm" aria-label={t('ana.close')} />
              </Drawer.CloseTrigger>
            </Flex>
            <Drawer.Body px="2" py="2">
              {children}
            </Drawer.Body>
          </Drawer.Content>
        </Drawer.Positioner>
      </Portal>
    </Drawer.Root>
  );
}
