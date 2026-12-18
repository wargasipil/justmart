import { Box, Button, chakra, HStack, NativeSelect, Popover, Portal, Stack, Tag, Text } from '@chakra-ui/react';
import { icons, SearchInput } from '@wargasipil/san-ui-kit';
import { useEffect, useState } from 'react';

import { useCashiers } from '../../orders/queries';
import { type AnaFilters, type FilterName, filtersOn, limitsOf } from '../model/filters';
import { type PickKind, useFilterNames, usePickSearch } from '../queries';
import { useWords } from '../words';
import { Sheet } from './Sheet';

// Analitik's filters (P7): Kasir, Produk and Pelanggan. Desktop: a Filter
// button in the toolbar opens a popover with the three; phones: a Filter
// button beside the period opens a bottom sheet with the same. Under the
// toolbar: a removable chip per filter on, and a line saying which numbers a
// filter does not reach (model/filters). A product and a customer never go
// together (picking one clears the other).

export interface FilterProps {
  filters: AnaFilters;
  onFilter(name: FilterName, id: string): void;
  onClear(): void;
}

// PickSearch picks one product or customer, searched on the server (8
// matches, 250 ms after the last key); the chosen one shows with Ganti.
function PickSearch({ kind, value, name, onChange }: { kind: PickKind; value: string; name: string; onChange(id: string): void }) {
  const { t } = useWords();
  const [text, setText] = useState('');
  const [query, setQuery] = useState('');
  useEffect(() => {
    const h = setTimeout(() => setQuery(text.trim()), 250);
    return () => clearTimeout(h);
  }, [text]);
  const found = usePickSearch(kind, query);
  if (value) {
    return (
      <HStack borderWidth="1px" borderColor="border" rounded="md" px="3" minH="10" justify="space-between" data-testid={`filter-${kind}-chosen`}>
        <Text textStyle="sm" truncate>
          {name || '…'}
        </Text>
        <Button size="xs" variant="ghost" onClick={() => onChange('')}>
          {t('ana.filter.change')}
        </Button>
      </HStack>
    );
  }
  const rows = found.data ?? [];
  return (
    <Stack gap="1.5" w="full">
      <SearchInput
        w="full"
        value={text}
        onValueChange={({ value: v }) => setText(v)}
        placeholder={t(`ana.filter.search_${kind}`)}
        aria-label={t(`ana.filter.${kind}`)}
        data-testid={`filter-${kind}`}
      />
      {query !== '' && (
        <Box borderWidth="1px" borderColor="border" rounded="md" p="1">
          {rows.length === 0 ? (
            <Text textStyle="sm" color="ink.muted" px="2" py="1">
              {found.isFetching ? t('ana.filter.searching') : t('ana.filter.none')}
            </Text>
          ) : (
            rows.map((r) => (
              <Button
                key={r.id}
                variant="ghost"
                size="sm"
                w="full"
                justifyContent="flex-start"
                onClick={() => {
                  onChange(r.id);
                  setText('');
                }}
                data-testid={`filter-${kind}-option`}
              >
                <Text truncate>{r.name}</Text>
                {r.sub && (
                  <chakra.span color="ink.muted" fontFamily="mono" textStyle="xs">
                    {r.sub}
                  </chakra.span>
                )}
              </Button>
            ))
          )}
        </Box>
      )}
    </Stack>
  );
}

// FilterFields are the three filters, one under the other.
function FilterFields({ filters, onFilter }: Pick<FilterProps, 'filters' | 'onFilter'>) {
  const { t } = useWords();
  const cashiers = useCashiers(true).data ?? [];
  const names = useFilterNames(filters).data;
  return (
    <Stack gap="4">
      <Stack gap="1">
        <Text textStyle="sm" fontWeight="medium">
          {t('ana.filter.user')}
        </Text>
        <NativeSelect.Root size="sm">
          <NativeSelect.Field
            value={filters.user}
            onChange={(e) => onFilter('user', e.target.value)}
            aria-label={t('ana.filter.user')}
            data-testid="filter-user"
          >
            <option value="">{t('ana.filter.anyUser')}</option>
            {cashiers.map((u) => (
              <option key={u.id} value={u.id}>
                {u.name || u.email}
              </option>
            ))}
          </NativeSelect.Field>
          <NativeSelect.Indicator />
        </NativeSelect.Root>
      </Stack>
      <Stack gap="1">
        <Text textStyle="sm" fontWeight="medium">
          {t('ana.filter.product')}
        </Text>
        <PickSearch kind="product" value={filters.product} name={names?.product ?? ''} onChange={(id) => onFilter('product', id)} />
      </Stack>
      <Stack gap="1">
        <Text textStyle="sm" fontWeight="medium">
          {t('ana.filter.customer')}
        </Text>
        <PickSearch kind="customer" value={filters.customer} name={names?.customer ?? ''} onChange={(id) => onFilter('customer', id)} />
        <Text textStyle="xs" color="ink.muted">
          {t('ana.filter.exclusive')}
        </Text>
      </Stack>
    </Stack>
  );
}

// FilterButton is the toolbar's Filter (md and up) with "· n" while any is on.
export function FilterButton({ filters, onFilter, onClear }: FilterProps) {
  const { t } = useWords();
  const n = filtersOn(filters);
  return (
    <Popover.Root positioning={{ placement: 'bottom-start' }} lazyMount>
      <Popover.Trigger asChild>
        <Button size="sm" variant="outline" bg="surface" data-testid="ana-filter">
          <icons.filter />
          {t('ana.filter.button')}
          {n > 0 && ` · ${n}`}
        </Button>
      </Popover.Trigger>
      <Portal>
        <Popover.Positioner>
          <Popover.Content w="80">
            <Popover.Body>
              <FilterFields filters={filters} onFilter={onFilter} />
            </Popover.Body>
            <Popover.Footer>
              <Button size="sm" variant="ghost" onClick={onClear}>
                {t('ana.filter.reset')}
              </Button>
            </Popover.Footer>
          </Popover.Content>
        </Popover.Positioner>
      </Portal>
    </Popover.Root>
  );
}

// FilterSheet is the phone's filter bottom sheet.
export function FilterSheet({ open, onOpenChange, ...props }: FilterProps & { open: boolean; onOpenChange(open: boolean): void }) {
  const { t } = useWords();
  return (
    <Sheet title={t('ana.filter.button')} open={open} onOpenChange={onOpenChange} data-testid="filter-sheet">
      <Stack gap="4" px="2" py="2">
        <FilterFields filters={props.filters} onFilter={props.onFilter} />
        <Button variant="ghost" onClick={props.onClear}>
          {t('ana.filter.reset')}
        </Button>
      </Stack>
    </Sheet>
  );
}

// FilterChips are the filters on, each removable, and the line saying what
// they do not reach.
export function FilterChips({ filters, onFilter }: Pick<FilterProps, 'filters' | 'onFilter'>) {
  const { t } = useWords();
  const names = useFilterNames(filters).data;
  if (filtersOn(filters) === 0) return null;
  const chip = (name: FilterName) =>
    filters[name] ? (
      <Tag.Root key={name} size="lg" colorPalette="brand" variant="subtle" rounded="md" data-testid={`chip-${name}`}>
        <Tag.Label>{t(`ana.filter.chip_${name}`, { name: names?.[name] || '…' })}</Tag.Label>
        <Tag.EndElement>
          <Tag.CloseTrigger aria-label={t('ana.filter.remove', { name: t(`ana.filter.${name}`) })} onClick={() => onFilter(name, '')} />
        </Tag.EndElement>
      </Tag.Root>
    ) : null;
  return (
    <Stack gap="1.5" data-testid="ana-filters-on">
      <HStack gap="2" wrap="wrap">
        {chip('user')}
        {chip('product')}
        {chip('customer')}
      </HStack>
      {limitsOf(filters).map((k) => (
        <Text key={k} textStyle="xs" color="ink.muted" data-testid={`limit-${k}`}>
          {t(`ana.filter.limit_${k}`)}
        </Text>
      ))}
    </Stack>
  );
}
