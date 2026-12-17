import { chakra } from '@chakra-ui/react';
import { CheckIcon } from 'lucide-react';
import type { ReactNode } from 'react';

export interface SheetOptionProps {
  on: boolean;
  onClick(): void;
  children: ReactNode;
  // end is shown at the row's end instead of the tick (a sort direction).
  end?: ReactNode;
  'data-testid'?: string;
}

// SheetOption is one choice in a bottom sheet: a tall row, the one on bold
// and brand with a tick at its end.
export function SheetOption({ on, onClick, children, end, ...rest }: SheetOptionProps) {
  return (
    <chakra.button
      type="button"
      role="menuitemradio"
      aria-checked={on}
      onClick={onClick}
      display="flex"
      alignItems="center"
      gap="3"
      w="full"
      minH="11"
      px="3"
      rounded="md"
      textAlign="start"
      fontWeight={on ? 'semibold' : 'normal'}
      color={on ? 'brand.fg' : 'ink'}
      _hover={{ bg: 'bg.muted' }}
      {...rest}
    >
      <chakra.span flex="1">{children}</chakra.span>
      {end ?? (on && <CheckIcon size={16} aria-hidden />)}
    </chakra.button>
  );
}
