import { useMemo, useState } from "react";
import { Box, Button, Field, Heading, HStack, SimpleGrid, Spinner, Stack, Text } from "@chakra-ui/react";
import { zodResolver } from "@hookform/resolvers/zod";
import { Pencil } from "lucide-react";
import { Controller, useForm } from "react-hook-form";
import { useTranslation } from "react-i18next";
import { z } from "zod";

import AccountSelect from "../../components/AccountSelect";
import EntityDialog from "../../components/EntityDialog";
import { useAuth } from "../../lib/auth";
import { useServerFormErrors } from "../../lib/formErrors";
import { useResetOnOpen } from "../../lib/formReset";
import { canManageFinance, canSeeFinance } from "../../lib/roles";
import { toast } from "../../lib/toaster";
import { useSetWarehouseAccountsMutation, useWarehouseAccountsQuery } from "../../queries/finance";
import { useAccountRefs } from "../../queries/refs";
import { InfoField } from "./financeBits";

// Where a warehouse's takings land: the Keuangan account its CASH sales post
// to, and the one its NON-CASH sales (QRIS, card, transfer) post to. Unset =
// those sales post nothing. Shown on the warehouse detail page to whoever can
// read Keuangan; only the owner can change it (SetWarehouseAccounts is OWNER).
//
// Deliberately NOT part of the warehouse edit form: UpdateWarehouse is a full
// replace of name/address/phone, so folding these in would let any older
// caller zero them; they have their own RPC instead.
export default function WarehouseAccountsCard({ warehouseId }: { warehouseId: string }) {
  const { t } = useTranslation();
  const { user } = useAuth();
  const canSee = canSeeFinance(user?.role);
  const canManage = canManageFinance(user?.role);
  const [editing, setEditing] = useState(false);
  const q = useWarehouseAccountsQuery(warehouseId, canSee);
  const row = q.data;
  const refs = useAccountRefs(
    useMemo(() => [row?.cashAccountId ?? "", row?.nonCashAccountId ?? ""], [row]),
  );

  if (!canSee) return null;

  const name = (id: string | undefined) => (id ? (refs.get(id)?.name ?? "—") : "—");

  return (
    <Box bg="bg.subtle" borderWidth="1px" borderRadius="lg" p={4}>
      <HStack justify="space-between" mb={1} wrap="wrap" gap={2}>
        <Heading size="sm">{t("finance.warehouse.title")}</Heading>
        {canManage && (
          <Button size="xs" variant="ghost" onClick={() => setEditing(true)} disabled={!row}>
            <Pencil size={14} />
            {t("finance.warehouse.change")}
          </Button>
        )}
      </HStack>
      <Text fontSize="sm" color="fg.muted" mb={3}>
        {t("finance.warehouse.description")}
      </Text>
      {q.isLoading ? (
        <Spinner size="sm" />
      ) : (
        <SimpleGrid columns={{ base: 1, md: 2 }} gap={4}>
          <InfoField label={t("finance.warehouse.cash")}>
            <Text>{name(row?.cashAccountId)}</Text>
            {!row?.cashAccountId && (
              <Text fontSize="xs" color="fg.muted">
                {t("finance.warehouse.unset")}
              </Text>
            )}
          </InfoField>
          <InfoField label={t("finance.warehouse.nonCash")}>
            <Text>{name(row?.nonCashAccountId)}</Text>
            {!row?.nonCashAccountId && (
              <Text fontSize="xs" color="fg.muted">
                {t("finance.warehouse.unset")}
              </Text>
            )}
          </InfoField>
        </SimpleGrid>
      )}

      <WarehouseAccountsDialog
        open={editing}
        onClose={() => setEditing(false)}
        warehouseId={warehouseId}
        cashAccountId={row?.cashAccountId ?? ""}
        nonCashAccountId={row?.nonCashAccountId ?? ""}
      />
    </Box>
  );
}

const Schema = z.object({ cashAccountId: z.string(), nonCashAccountId: z.string() });
type FormValues = z.infer<typeof Schema>;

function WarehouseAccountsDialog({
  open,
  onClose,
  warehouseId,
  cashAccountId,
  nonCashAccountId,
}: {
  open: boolean;
  onClose: () => void;
  warehouseId: string;
  cashAccountId: string;
  nonCashAccountId: string;
}) {
  const { t } = useTranslation();
  const setAccounts = useSetWarehouseAccountsMutation();
  const values: FormValues = { cashAccountId, nonCashAccountId };
  const form = useForm<FormValues>({ resolver: zodResolver(Schema), defaultValues: values });
  useResetOnOpen(form, open, values);
  const onServerError = useServerFormErrors(form);

  const submit = form.handleSubmit(async (v) => {
    try {
      await setAccounts.mutateAsync({ warehouseId, ...v });
      toast.success(t("finance.warehouse.saved"));
      onClose();
    } catch (err) {
      onServerError(err); // finance.account_archived / account_not_found → toast
    }
  });

  const picker = (name: keyof FormValues, label: string) => (
    <Controller
      control={form.control}
      name={name}
      render={({ field, fieldState }) => (
        <Field.Root invalid={!!fieldState.error}>
          <Field.Label>{label}</Field.Label>
          <AccountSelect value={field.value} onChange={field.onChange} placeholder={t("finance.warehouse.none")} />
          {fieldState.error ? (
            <Field.ErrorText>{fieldState.error.message}</Field.ErrorText>
          ) : (
            <Field.HelperText>{t("finance.warehouse.clearHint")}</Field.HelperText>
          )}
        </Field.Root>
      )}
    />
  );

  return (
    <EntityDialog
      open={open}
      onClose={onClose}
      title={t("finance.warehouse.title")}
      footer={
        <HStack justify="space-between">
          <Button variant="ghost" onClick={onClose}>
            {t("common.cancel")}
          </Button>
          <Button colorPalette="blue" onClick={submit} loading={setAccounts.isPending}>
            {t("common.save")}
          </Button>
        </HStack>
      }
    >
      <form onSubmit={submit}>
        <Stack gap={4}>
          <Text fontSize="sm" color="fg.muted">
            {t("finance.warehouse.effectHint")}
          </Text>
          {picker("cashAccountId", t("finance.warehouse.cash"))}
          {picker("nonCashAccountId", t("finance.warehouse.nonCash"))}
        </Stack>
      </form>
    </EntityDialog>
  );
}
