import { Field, HStack, Stack, Text } from "@chakra-ui/react";
import { useMemo } from "react";
import { Controller, useWatch, type UseFormReturn } from "react-hook-form";
import { useTranslation } from "react-i18next";
import { z } from "zod";

import EnumSelect from "../../components/EnumSelect";
import FormField from "../../components/FormField";
import { AccountType } from "../../gen/finance_iface/v1/finance_pb";
import { ACCOUNT_TYPES, accountTypeKey } from "../../lib/finance";
import { AccountTypeBadge } from "./financeBits";

// The form body the create and edit account drawers share: the type (a picker
// on create, a read-only badge on edit — the type is chosen once), then name,
// the bank fields and the description. A cash box has no bank, number or
// holder, so those hide for CASH; for BANK / E-WALLET the number is required
// (the server says the same with finance.account_number_required).

// Plain rules, no inline messages — the global Zod map translates them.
export const accountBaseFields = {
  name: z.string().trim().min(1),
  provider: z.string(),
  accountNumber: z.string(),
  holderName: z.string(),
  description: z.string(),
};

/** superRefine step: a bank / e-wallet account must carry its number. */
export function requireNumberUnlessCash(type: number, accountNumber: string, ctx: z.RefinementCtx) {
  if (type !== AccountType.CASH && !accountNumber.trim()) {
    ctx.addIssue({ code: z.ZodIssueCode.custom, path: ["accountNumber"], params: { i18n: "validation.required" } });
  }
}

export type AccountSharedValues = {
  type: number;
  name: string;
  provider: string;
  accountNumber: string;
  holderName: string;
  description: string;
};

export default function AccountFormFields<T extends AccountSharedValues>({
  form,
  lockedType,
}: {
  form: UseFormReturn<T>;
  /** Edit: the account's type, shown read-only. Omit on create for the picker. */
  lockedType?: AccountType;
}) {
  const { t } = useTranslation();
  // Narrowed to the shared shape: both forms carry these keys.
  const f = form as unknown as UseFormReturn<AccountSharedValues>;
  const type = useWatch({ control: f.control, name: "type" });
  const isCash = Number(type) === AccountType.CASH;
  // New identity per language: EnumSelect memoizes its labels on `items`.
  const typeItems = useMemo(() => [...ACCOUNT_TYPES], [t]);
  return (
    <>
      {lockedType != null ? (
        <Stack gap={1}>
          <Text fontSize="sm" fontWeight="medium">
            {t("finance.fields.type")}
          </Text>
          <HStack>
            <AccountTypeBadge type={lockedType} />
          </HStack>
          <Text fontSize="xs" color="fg.muted">
            {t("finance.hints.typeFixed")}
          </Text>
        </Stack>
      ) : (
        <Controller
          control={f.control}
          name="type"
          render={({ field, fieldState }) => (
            <Field.Root required invalid={!!fieldState.error}>
              <Field.Label>
                {t("finance.fields.type")}
                <Field.RequiredIndicator />
              </Field.Label>
              <EnumSelect
                value={String(field.value)}
                onChange={(v) => field.onChange(Number(v))}
                items={typeItems}
                itemToString={(ty) => t(`finance.types.${accountTypeKey(ty)}`)}
                itemToValue={(ty) => String(ty)}
              />
              {fieldState.error ? (
                <Field.ErrorText>{fieldState.error.message}</Field.ErrorText>
              ) : (
                <Field.HelperText>{t("finance.hints.typeFixed")}</Field.HelperText>
              )}
            </Field.Root>
          )}
        />
      )}
      <FormField control={f.control} name="name" label={t("finance.fields.name")} required />
      {!isCash && (
        <>
          <FormField
            control={f.control}
            name="provider"
            label={t("finance.fields.provider")}
            placeholder={t("finance.hints.providerPlaceholder")}
          />
          <FormField control={f.control} name="accountNumber" label={t("finance.fields.accountNumber")} required />
          <FormField control={f.control} name="holderName" label={t("finance.fields.holderName")} />
        </>
      )}
      <FormField control={f.control} name="description" label={t("finance.fields.description")} />
    </>
  );
}
