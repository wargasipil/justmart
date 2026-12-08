import { useEffect, useMemo, useState } from "react";
import {
  Box,
  Button,
  HStack,
  Input,
  SimpleGrid,
  Spinner,
  Stack,
  StackSeparator,
  Switch,
  Table,
  Text,
} from "@chakra-ui/react";
import { Plus, Search } from "lucide-react";
import { useTranslation } from "react-i18next";
import { useNavigate } from "react-router-dom";

import EnumSelect from "../../components/EnumSelect";
import PageHeader from "../../components/PageHeader";
import Pagination from "../../components/Pagination";
import SummaryTile from "../../components/SummaryTile";
import TableScroll from "../../components/TableScroll";
import { AccountStatus, AccountType, type FinancialAccount } from "../../gen/finance_iface/v1/finance_pb";
import { useAuth } from "../../lib/auth";
import { ACCOUNT_TYPES, accountTypeKey } from "../../lib/finance";
import { formatCount, formatMoney, formatUnixOrDash } from "../../lib/format";
import { usePageState } from "../../lib/pagination";
import { canManageFinance } from "../../lib/roles";
import { useAccountsQuery, useAccountsSummaryQuery } from "../../queries/finance";
import { CreateAccountDrawer } from "./accountDrawers";
import AccountListItemMobile, { AccountListItemMobileSkeleton } from "./AccountListItemMobile";
import { AccountName, AccountTypeBadge, BalanceText } from "./financeBits";

const TYPE_FILTER = [AccountType.UNSPECIFIED, ...ACCOUNT_TYPES] as const;

// Keuangan ▸ Akun: every place the shop keeps money — cash boxes, bank
// accounts, e-wallets — with its balance. The tiles summarize the SAME filtered
// set as the table (GetAccountsSummary shares ListAccounts' predicate), so they
// keep describing the table as the user pages. Rows open the account's detail
// page, which holds the statement and every action; Admin reads, only the
// owner creates (canManageFinance).
export default function Accounts() {
  const { t } = useTranslation();
  const navigate = useNavigate();
  const { user } = useAuth();
  const canManage = canManageFinance(user?.role);
  const [searchInput, setSearchInput] = useState("");
  const [query, setQuery] = useState("");
  const [type, setType] = useState<AccountType>(AccountType.UNSPECIFIED);
  const [includeArchived, setIncludeArchived] = useState(false);
  const [createOpen, setCreateOpen] = useState(false);
  // A new array when the language changes: EnumSelect memoizes its labels on
  // the items' identity, so a module constant would freeze them.
  const typeItems = useMemo(() => [...TYPE_FILTER], [t]);

  // Debounce the search box (250ms) into the query that drives the request.
  useEffect(() => {
    const h = setTimeout(() => setQuery(searchInput.trim()), 250);
    return () => clearTimeout(h);
  }, [searchInput]);

  const { page, setPage, pageSize, setPageSize } = usePageState(`${query}|${type}|${includeArchived}`);
  const listQ = useAccountsQuery({ query, type, includeArchived, page, pageSize });
  const summaryQ = useAccountsSummaryQuery({ query, type, includeArchived });
  const s = summaryQ.data;
  const filtered = !!query || type !== AccountType.UNSPECIFIED || includeArchived;
  const emptyText = filtered ? t("common.noResults") : t("finance.accounts.empty");
  const open = (a: FinancialAccount) => navigate(`/finance/accounts/${a.id}`);

  return (
    <Box>
      <PageHeader
        title={t("finance.accounts.title")}
        description={t("finance.accounts.description")}
        actions={
          canManage && (
            <Button size="sm" colorPalette="blue" onClick={() => setCreateOpen(true)}>
              <Plus size={16} />
              {t("finance.accounts.add")}
            </Button>
          )
        }
      />

      <Stack gap={4}>
        {/* Money on the first row, counts on the second — one figure per tile. */}
        <SimpleGrid columns={{ base: 1, sm: 2, lg: 4 }} gap={3}>
          <SummaryTile
            label={t("finance.accounts.summary.total")}
            value={formatMoney(s?.totalBalance ?? 0n)}
            tone={(s?.totalBalance ?? 0n) < 0n ? "danger" : "default"}
          />
          <SummaryTile
            label={t("finance.accounts.summary.cash")}
            value={formatMoney(s?.cashBalance ?? 0n)}
            tone={(s?.cashBalance ?? 0n) < 0n ? "danger" : "default"}
          />
          <SummaryTile
            label={t("finance.accounts.summary.bank")}
            value={formatMoney(s?.bankBalance ?? 0n)}
            tone={(s?.bankBalance ?? 0n) < 0n ? "danger" : "default"}
          />
          <SummaryTile
            label={t("finance.accounts.summary.ewallet")}
            value={formatMoney(s?.ewalletBalance ?? 0n)}
            tone={(s?.ewalletBalance ?? 0n) < 0n ? "danger" : "default"}
          />
          <SummaryTile label={t("finance.accounts.summary.count")} value={formatCount(s?.accountCount ?? 0)} />
          <SummaryTile
            label={t("finance.accounts.summary.belowZero")}
            value={formatCount(s?.belowZeroCount ?? 0)}
            tone={(s?.belowZeroCount ?? 0) > 0 ? "danger" : "default"}
          />
        </SimpleGrid>

        {/* Wraps on a phone: a fixed-width search box beside two more controls
            is what pushes a 390px viewport sideways. */}
        <HStack gap={3} wrap="wrap">
          <Box position="relative" width={{ base: "full", sm: "280px" }}>
            <Box position="absolute" left={2} top="50%" transform="translateY(-50%)" color="fg.muted">
              <Search size={14} />
            </Box>
            <Input
              size="sm"
              pl={7}
              placeholder={t("finance.accounts.searchPlaceholder")}
              aria-label={t("finance.accounts.searchPlaceholder")}
              value={searchInput}
              onChange={(e) => setSearchInput(e.target.value)}
            />
          </Box>
          <EnumSelect
            size="sm"
            width="180px"
            ariaLabel={t("finance.fields.type")}
            value={String(type)}
            onChange={(v) => setType(Number(v) as AccountType)}
            items={typeItems}
            itemToString={(ty) =>
              ty === AccountType.UNSPECIFIED ? t("finance.accounts.allTypes") : t(`finance.types.${accountTypeKey(ty)}`)
            }
            itemToValue={(ty) => String(ty)}
          />
          <Switch.Root checked={includeArchived} onCheckedChange={(d) => setIncludeArchived(d.checked)}>
            <Switch.HiddenInput />
            <Switch.Control />
            <Switch.Label>{t("common.showArchived")}</Switch.Label>
          </Switch.Root>
        </HStack>

        {listQ.isLoading ? (
          <>
            <Box hideBelow="md" p={8} textAlign="center">
              <Spinner />
            </Box>
            <Stack hideFrom="md" gap={0} separator={<StackSeparator />}>
              {Array.from({ length: 5 }, (_, i) => (
                <AccountListItemMobileSkeleton key={i} />
              ))}
            </Stack>
          </>
        ) : (
          <>
            {/* Two layouts by CSS breakpoint, like every list page: md+ gets the
                table, a phone one tappable row per account. The rows come after
                the table in the DOM so a desktop getByText(...).first() still
                lands on the visible table. */}
            <Box hideBelow="md">
              <TableScroll>
                <Table.Root size="sm" stickyHeader interactive>
                  <Table.Header bg="bg.muted">
                    <Table.Row>
                      <Table.ColumnHeader>{t("finance.fields.name")}</Table.ColumnHeader>
                      <Table.ColumnHeader>{t("finance.fields.type")}</Table.ColumnHeader>
                      <Table.ColumnHeader>{t("finance.fields.provider")}</Table.ColumnHeader>
                      <Table.ColumnHeader>{t("finance.fields.accountNumber")}</Table.ColumnHeader>
                      <Table.ColumnHeader textAlign="end">{t("finance.fields.balance")}</Table.ColumnHeader>
                      <Table.ColumnHeader>{t("finance.fields.reconciledAt")}</Table.ColumnHeader>
                      <Table.ColumnHeader textAlign="end">{t("finance.fields.warehouseUse")}</Table.ColumnHeader>
                    </Table.Row>
                  </Table.Header>
                  <Table.Body>
                    {listQ.rows.map((a) => {
                      const archived = a.status === AccountStatus.ARCHIVED;
                      return (
                        <Table.Row
                          key={a.id}
                          cursor="pointer"
                          opacity={archived ? 0.6 : 1}
                          onClick={() => open(a)}
                        >
                          <Table.Cell>
                            <AccountName name={a.name} archived={archived} />
                          </Table.Cell>
                          <Table.Cell>
                            <AccountTypeBadge type={a.type} />
                          </Table.Cell>
                          <Table.Cell>{a.provider || "—"}</Table.Cell>
                          <Table.Cell fontFamily="mono">{a.accountNumber || "—"}</Table.Cell>
                          <Table.Cell textAlign="end">
                            <BalanceText amount={a.balance} />
                          </Table.Cell>
                          <Table.Cell color="fg.muted">
                            {a.reconciledAt > 0n ? formatUnixOrDash(a.reconciledAt) : t("finance.neverReconciled")}
                          </Table.Cell>
                          <Table.Cell textAlign="end">{formatCount(a.warehouseUseCount)}</Table.Cell>
                        </Table.Row>
                      );
                    })}
                    {listQ.rows.length === 0 && (
                      <Table.Row>
                        <Table.Cell colSpan={7}>
                          <Text color="fg.muted" textAlign="center" py={4}>
                            {emptyText}
                          </Text>
                        </Table.Cell>
                      </Table.Row>
                    )}
                  </Table.Body>
                </Table.Root>
              </TableScroll>
            </Box>
            <Stack hideFrom="md" gap={0} separator={<StackSeparator />}>
              {listQ.rows.map((a) => (
                <AccountListItemMobile key={a.id} account={a} onClick={() => open(a)} />
              ))}
              {listQ.rows.length === 0 && (
                <Text color="fg.muted" textAlign="center" py={4}>
                  {emptyText}
                </Text>
              )}
            </Stack>
          </>
        )}

        <Pagination
          page={page}
          pageSize={pageSize}
          total={listQ.total}
          loading={listQ.isPlaceholderData}
          onPageChange={setPage}
          onPageSizeChange={setPageSize}
        />
      </Stack>

      {/* Always mounted, driven by `open` (Dialog mount HARD RULE); only the
          owner ever gets the button that opens it. */}
      <CreateAccountDrawer open={createOpen} onClose={() => setCreateOpen(false)} />
    </Box>
  );
}
