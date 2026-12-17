import { DataTable, EmptyState} from '@wargasipil/san-ui-kit';
import type { ReactNode } from 'react';
import { useWords } from '../words';
import type { TableSpec } from '../tables';
import { shownColumns } from '../model/view';

export interface ViewTableProps<T, K extends string> {
  spec: TableSpec<T, K>;
  hidden: readonly string[];
  phone: boolean;
  // toolbar is put in the card's toolbar, before the search; children after it.
  toolbar?: ReactNode;
  actions?: ReactNode;
}

// ViewTable is a view's table in one white card with its toolbar (the list
// rule: toolbar, table and pagination in one card on the grey page). On
// desktop it sorts by a click on a header and searches itself; on a phone
// the rows come sorted (the Sort sheet) and show as cards.
export function ViewTable<T, K extends string>({ spec, hidden, phone, toolbar, actions }: ViewTableProps<T, K>) {
  const { t } = useWords();
  const columns = shownColumns(spec.columns, hidden).map((c) => (phone ? { ...c, sortable: false } : c));
  const hasToolbar = !phone && (toolbar || actions || spec.search);
  return (
    <DataTable.Root<T, K>
      rows={phone ? spec.shown : spec.rows}
      columns={columns}
      rowKey={spec.rowKey}
      sort={phone ? null : spec.sort}
      onSortChange={({ sort }) => spec.onSort(sort)}
      search={phone ? undefined : spec.search}
      query={spec.query}
      onQueryChange={({ query }) => spec.onQuery(query)}
      onRowClick={spec.onRowClick}
      loading={spec.loading}
      label={spec.label}
      data-testid="analytics-table"
    >
      {hasToolbar && (
        <DataTable.Toolbar>
          {toolbar}
          {spec.search && <DataTable.Search placeholder={spec.searchLabel} />}
          {actions && <DataTable.Actions>{actions}</DataTable.Actions>}
        </DataTable.Toolbar>
      )}
      <DataTable.Table
        empty={
          <EmptyState.Root size="sm">
            <EmptyState.Title>{t('ana.empty')}</EmptyState.Title>
            <EmptyState.Description>{t('ana.emptyHint')}</EmptyState.Description>
          </EmptyState.Root>
        }
      />
      <DataTable.Pagination />
    </DataTable.Root>
  );
}
