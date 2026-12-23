import { createListCollection, Select } from "@chakra-ui/react";
import { FormDialog, SanSkeleton } from "@wargasipil/san-ui-kit";
import { notify } from "../../../lib/notify";
import { useEffect, useMemo, useState } from "react";
import { useTranslation } from "react-i18next";

import { WAREHOUSE_KEY } from "../../../lib/transport";
import { K } from "../format";
import type { MoneyAccount } from "../model";
import { useSetWarehouseAccounts, useWarehouseAccounts } from "../queries";
import { showServerError } from "../serverErrors";
import { AccountSelect } from "./AccountSelect";
import { FormField } from "./FormField";

type Errors = Partial<Record<"cash" | "nonCash", string>>;

export interface SalesAccountsDialogProps {
  open: boolean;
  onOpenChange(details: { open: boolean }): void;
  accounts: readonly MoneyAccount[];
}

// SalesAccountsDialog is "Akun untuk penjualan" (the list's "..."): which
// account the money of cash sales goes into, and which takes the non-cash
// ones (card, QRIS, transfer). Keuangan sets them per warehouse
// (List/SetWarehouseAccounts: each warehouse's takings accounts), so a shop
// with more than one warehouse picks the warehouse first; it starts on the
// active one. Both are required here (a warehouse with none set posts its
// sales nowhere).
export function SalesAccountsDialog({ open, onOpenChange, accounts }: SalesAccountsDialogProps) {
  const { t } = useTranslation();
  const current = useWarehouseAccounts(open);
  const setAccounts = useSetWarehouseAccounts();
  const warehouses = useMemo(() => current.data ?? [], [current.data]);
  const [warehouseId, setWarehouseId] = useState<string | null>(null);
  const [cash, setCash] = useState<string | null>(null);
  const [nonCash, setNonCash] = useState<string | null>(null);
  const [errors, setErrors] = useState<Errors>({});
  const collection = useMemo(
    () => createListCollection({ items: warehouses, itemToString: (w) => w.warehouseName, itemToValue: (w) => w.warehouseId }),
    [warehouses],
  );

  // Start on the active warehouse (else the first) once the list is in.
  useEffect(() => {
    if (warehouseId || warehouses.length === 0) return;
    const active = localStorage.getItem(WAREHOUSE_KEY);
    setWarehouseId((warehouses.find((w) => w.warehouseId === active) ?? warehouses[0]!).warehouseId);
  }, [warehouseId, warehouses]);

  // Show the chosen warehouse's accounts.
  useEffect(() => {
    const w = warehouses.find((x) => x.warehouseId === warehouseId);
    if (!w) return;
    setCash(w.cashAccountId || null);
    setNonCash(w.nonCashAccountId || null);
    setErrors({});
  }, [warehouseId, warehouses]);

  return (
    <FormDialog
      open={open}
      onOpenChange={onOpenChange}
      title={t(`${K}form.salesTitle`)}
      description={t(`${K}form.salesDescription`)}
      saveLabel={t("common.save")}
      cancelLabel={t("common.cancel")}
      onSubmit={async () => {
        const e: Errors = {};
        if (!cash) e.cash = t(`${K}err.accountRequired`);
        if (!nonCash) e.nonCash = t(`${K}err.accountRequired`);
        setErrors(e);
        if (!warehouseId || !cash || !nonCash) return false;
        await setAccounts.mutateAsync({ warehouseId, cashAccountId: cash, nonCashAccountId: nonCash });
        notify(t(`${K}toast.salesSaved`), "success");
      }}
      // The server does not say which of the two it refused, so a refusal
      // is the failed-save toast.
      onError={(err) => showServerError(err, {}, () => undefined, t)}
    >
      {current.isPending ? (
        <SanSkeleton shape="line" lines={4} />
      ) : (
        <>
          {warehouses.length > 1 && (
            <FormField label={t(`${K}form.salesWarehouse`)} required>
              <Select.Root
                collection={collection}
                value={warehouseId ? [warehouseId] : []}
                onValueChange={(d) => d.value[0] && setWarehouseId(d.value[0])}
                positioning={{ sameWidth: true }}
              >
                <Select.HiddenSelect />
                <Select.Control>
                  <Select.Trigger>
                    <Select.ValueText />
                  </Select.Trigger>
                  <Select.IndicatorGroup>
                    <Select.Indicator />
                  </Select.IndicatorGroup>
                </Select.Control>
                <Select.Positioner>
                  <Select.Content>
                    {warehouses.map((w) => (
                      <Select.Item key={w.warehouseId} item={w}>
                        {w.warehouseName}
                        <Select.ItemIndicator />
                      </Select.Item>
                    ))}
                  </Select.Content>
                </Select.Positioner>
              </Select.Root>
            </FormField>
          )}
          <FormField label={t(`${K}form.salesCash`)} hint={t(`${K}form.salesCashHint`)} required error={errors.cash}>
            <AccountSelect accounts={accounts} value={cash} onChange={setCash} />
          </FormField>
          <FormField label={t(`${K}form.salesNonCash`)} hint={t(`${K}form.salesNonCashHint`)} required error={errors.nonCash}>
            <AccountSelect accounts={accounts} value={nonCash} onChange={setNonCash} />
          </FormField>
        </>
      )}
    </FormDialog>
  );
}
