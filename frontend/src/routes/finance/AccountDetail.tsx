import { useState } from "react";
import { Box, Button, Heading, HStack, SimpleGrid, Spinner, Stack, Text } from "@chakra-ui/react";
import {
  Archive,
  ArchiveRestore,
  ArrowDownToLine,
  ArrowRightLeft,
  ArrowUpFromLine,
  Pencil,
  Scale,
} from "lucide-react";
import { useTranslation } from "react-i18next";
import { useParams } from "react-router-dom";

import BackButton from "../../components/BackButton";
import ConfirmDialog from "../../components/ConfirmDialog";
import PageHeader from "../../components/PageHeader";
import { AccountStatus, AccountType, CapitalDirection } from "../../gen/finance_iface/v1/finance_pb";
import { useAuth } from "../../lib/auth";
import { useCrumbLabel } from "../../lib/breadcrumbs";
import { formatCount, formatMoney, formatUnix } from "../../lib/format";
import { canManageFinance } from "../../lib/roles";
import { toast } from "../../lib/toaster";
import { useAccountQuery, useArchiveAccountMutation, useRestoreAccountMutation } from "../../queries/finance";
import { CapitalDialog, ReconcileDialog, TransferDialog } from "./accountDialogs";
import { EditAccountDrawer } from "./accountDrawers";
import AccountStatement from "./AccountStatement";
import { AccountTypeBadge, ArchivedBadge, BalanceText, InfoField } from "./financeBits";

// One Keuangan account: its details and balance, the owner's hand actions
// (edit, transfer, capital in/out, reconcile, archive/restore) and the
// statement. Admin (PHARMACIST) gets the same page read-only — every action
// hangs off canManageFinance, mirroring the OWNER-only write RPCs.
//
// An archived account is history: it takes no new money, so only Edit and
// Restore remain. Archiving needs a zero balance and no warehouse posting its
// takings here; the confirm says which of those still stands in the way, and
// the server's own token (finance.balance_not_zero / finance.account_in_use)
// is the authority if the page was stale.
export default function AccountDetail() {
  const { t } = useTranslation();
  const { id = "" } = useParams();
  const { user } = useAuth();
  const canManage = canManageFinance(user?.role);
  const accountQ = useAccountQuery(id);
  useCrumbLabel(accountQ.data?.name);

  const archive = useArchiveAccountMutation();
  const restore = useRestoreAccountMutation();
  const [editing, setEditing] = useState(false);
  const [transferOpen, setTransferOpen] = useState(false);
  const [capital, setCapital] = useState<CapitalDirection | null>(null);
  const [reconcileOpen, setReconcileOpen] = useState(false);
  const [pendingArchive, setPendingArchive] = useState(false);
  const [pendingRestore, setPendingRestore] = useState(false);

  if (accountQ.isLoading) {
    return (
      <Box p={8} textAlign="center">
        <Spinner />
      </Box>
    );
  }
  const acc = accountQ.data;
  if (!acc) {
    return (
      <Box p={8}>
        <BackButton to="/finance/accounts" />
        <Text color="fg.muted">{t("common.noResults")}</Text>
      </Box>
    );
  }

  const archived = acc.status === AccountStatus.ARCHIVED;
  const isCash = acc.type === AccountType.CASH;
  const archiveBlockers = [
    acc.balance !== 0n ? t("finance.archive.blockedBalance", { amount: formatMoney(acc.balance) }) : "",
    acc.warehouseUseCount > 0 ? t("finance.archive.blockedInUse", { count: acc.warehouseUseCount }) : "",
  ].filter(Boolean);

  const onArchive = async () => {
    try {
      await archive.mutateAsync({ id: acc.id });
      toast.success(t("finance.archive.archived"));
    } catch {
      /* finance.balance_not_zero / account_in_use: translated global toast */
    } finally {
      setPendingArchive(false);
    }
  };
  const onRestore = async () => {
    try {
      await restore.mutateAsync({ id: acc.id });
      toast.success(t("finance.archive.restored"));
    } catch {
      /* toast handled globally */
    } finally {
      setPendingRestore(false);
    }
  };

  return (
    <Box>
      <BackButton to="/finance/accounts" />
      <PageHeader
        title={acc.name}
        titleBadge={
          <HStack gap={2}>
            <AccountTypeBadge type={acc.type} />
            {archived && <ArchivedBadge />}
          </HStack>
        }
        description={t("finance.detail.description")}
        actions={
          canManage && (
            <>
              {!archived && (
                <>
                  <Button size="sm" colorPalette="blue" onClick={() => setTransferOpen(true)}>
                    <ArrowRightLeft size={14} />
                    {t("finance.actions.transfer")}
                  </Button>
                  <Button size="sm" variant="outline" onClick={() => setCapital(CapitalDirection.IN)}>
                    <ArrowDownToLine size={14} />
                    {t("finance.actions.capitalIn")}
                  </Button>
                  <Button size="sm" variant="outline" onClick={() => setCapital(CapitalDirection.OUT)}>
                    <ArrowUpFromLine size={14} />
                    {t("finance.actions.capitalOut")}
                  </Button>
                  <Button size="sm" variant="outline" onClick={() => setReconcileOpen(true)}>
                    <Scale size={14} />
                    {t("finance.actions.reconcile")}
                  </Button>
                </>
              )}
              <Button size="sm" variant="outline" onClick={() => setEditing(true)}>
                <Pencil size={14} />
                {t("common.edit")}
              </Button>
              {archived ? (
                <Button size="sm" variant="outline" colorPalette="green" onClick={() => setPendingRestore(true)}>
                  <ArchiveRestore size={14} />
                  {t("finance.actions.restore")}
                </Button>
              ) : (
                <Button size="sm" variant="outline" colorPalette="red" onClick={() => setPendingArchive(true)}>
                  <Archive size={14} />
                  {t("finance.actions.archive")}
                </Button>
              )}
            </>
          )
        }
      />

      <Stack gap={6}>
        <Box bg="bg.subtle" borderWidth="1px" borderRadius="lg" p={4}>
          <Heading size="sm" mb={3}>
            {t("finance.detail.infoSection")}
          </Heading>
          <SimpleGrid columns={{ base: 2, md: 4 }} gap={4}>
            <InfoField label={t("finance.fields.balance")}>
              <BalanceText amount={acc.balance} fontSize="xl" fontWeight="semibold" />
            </InfoField>
            {!isCash && (
              <>
                <InfoField label={t("finance.fields.provider")}>
                  <Text>{acc.provider || "—"}</Text>
                </InfoField>
                <InfoField label={t("finance.fields.accountNumber")}>
                  <Text fontFamily="mono">{acc.accountNumber || "—"}</Text>
                </InfoField>
                <InfoField label={t("finance.fields.holderName")}>
                  <Text>{acc.holderName || "—"}</Text>
                </InfoField>
              </>
            )}
            <InfoField label={t("finance.fields.reconciledAt")}>
              <Text>{acc.reconciledAt > 0n ? formatUnix(acc.reconciledAt) : t("finance.neverReconciled")}</Text>
            </InfoField>
            <InfoField label={t("finance.fields.warehouseUse")}>
              <Text>{formatCount(acc.warehouseUseCount)}</Text>
            </InfoField>
            <InfoField label={t("finance.fields.createdAt")}>
              <Text>{acc.createdAt > 0n ? formatUnix(acc.createdAt) : "—"}</Text>
            </InfoField>
            <InfoField label={t("finance.fields.description")}>
              <Text>{acc.description || "—"}</Text>
            </InfoField>
          </SimpleGrid>
        </Box>

        <AccountStatement accountId={acc.id} />
      </Stack>

      {/* Every overlay stays mounted and is driven by its own open state. */}
      <EditAccountDrawer account={editing ? acc : null} onClose={() => setEditing(false)} />
      <TransferDialog account={acc} open={transferOpen} onClose={() => setTransferOpen(false)} />
      <CapitalDialog account={acc} direction={capital} onClose={() => setCapital(null)} />
      <ReconcileDialog account={acc} open={reconcileOpen} onClose={() => setReconcileOpen(false)} />
      <ConfirmDialog
        open={pendingArchive}
        title={t("finance.actions.archive")}
        body={
          <Stack gap={2}>
            <Text fontSize="sm">{t("finance.archive.confirm", { name: acc.name })}</Text>
            {archiveBlockers.map((b) => (
              <Text key={b} fontSize="sm" color="fg.error">
                {b}
              </Text>
            ))}
          </Stack>
        }
        confirmLabel={t("finance.actions.archive")}
        loading={archive.isPending}
        onConfirm={onArchive}
        onCancel={() => setPendingArchive(false)}
      />
      <ConfirmDialog
        open={pendingRestore}
        title={t("finance.actions.restore")}
        body={t("finance.archive.confirmRestore", { name: acc.name })}
        confirmLabel={t("finance.actions.restore")}
        confirmColorPalette="blue"
        loading={restore.isPending}
        onConfirm={onRestore}
        onCancel={() => setPendingRestore(false)}
      />
    </Box>
  );
}
