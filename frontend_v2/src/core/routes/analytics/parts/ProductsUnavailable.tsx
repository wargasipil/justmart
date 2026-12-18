import { Box, Button } from '@chakra-ui/react';
import { EmptyState } from '@wargasipil/san-ui-kit';
import { FilterXIcon } from 'lucide-react';

import { useWords } from '../words';

// ProductsUnavailable is the Produk view while a customer filter is on:
// product sales are not kept per customer, so the view says so and offers to
// clear the customer.
export function ProductsUnavailable({ onClear }: { onClear(): void }) {
  const { t } = useWords();
  return (
    <Box borderWidth="1px" borderColor="border" rounded="lg" bg="surface" py="8" data-testid="products-unavailable">
      <EmptyState.Root size="md">
        <EmptyState.Indicator>
          <FilterXIcon />
        </EmptyState.Indicator>
        <EmptyState.Title>{t('ana.filter.productsTitle')}</EmptyState.Title>
        <EmptyState.Description>{t('ana.filter.productsHint')}</EmptyState.Description>
        <EmptyState.Actions>
          <Button size="sm" variant="outline" onClick={onClear} data-testid="clear-customer">
            {t('ana.filter.clearCustomer')}
          </Button>
        </EmptyState.Actions>
      </EmptyState.Root>
    </Box>
  );
}
