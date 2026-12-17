import { Box, Button, Spinner, Stack } from "@chakra-ui/react";
import { zodResolver } from "@hookform/resolvers/zod";
import { useMemo } from "react";
import { useForm } from "react-hook-form";
import { useTranslation } from "react-i18next";
import { z } from "zod";

import FormField from "../../components/FormField";
import { useServerFormErrors } from "../../lib/formErrors";
import { toast } from "../../lib/toaster";
import { useSettingsQuery, useUpdateSettingsMutation } from "../../queries/settings";

// The business type (pharmacy / retail) is not a setting: it is set in
// config.yaml (business.type) and changes by editing that file + restarting,
// so this form never sends it (UNSPECIFIED = keep the configured type).

const MAX_APP_TITLE_LEN = 60; // mirrors settings.MaxAppTitleLen on the backend

const Schema = z.object({
  lowStockThreshold: z.coerce.number().int().min(0),
  appTitle: z.string().max(MAX_APP_TITLE_LEN),
  refundWindowDays: z.coerce.number().int().min(0),
});
type FormValues = z.infer<typeof Schema>;

export default function SettingsGeneral() {
  const { t } = useTranslation();
  const q = useSettingsQuery();
  const save = useUpdateSettingsMutation();

  const values = useMemo<FormValues | undefined>(
    () =>
      q.data
        ? {
            lowStockThreshold: q.data.lowStockThreshold,
            appTitle: q.data.appTitle,
            refundWindowDays: q.data.refundWindowDays,
          }
        : undefined,
    [q.data],
  );
  const form = useForm<FormValues>({ resolver: zodResolver(Schema), values });
  const onServerError = useServerFormErrors(form);

  const onSubmit = form.handleSubmit(async (v) => {
    try {
      await save.mutateAsync({
        lowStockThreshold: v.lowStockThreshold,
        appTitle: v.appTitle,
        refundWindowDays: v.refundWindowDays,
      });
      toast.success(t("common.save") + " ✓");
    } catch (err) {
      onServerError(err);
    }
  });

  if (q.isLoading) {
    return (
      <Box p={8} textAlign="center">
        <Spinner />
      </Box>
    );
  }

  return (
    <Stack gap={4} maxW="md">
      <FormField
        control={form.control}
        name="appTitle"
        label={t("settings.appTitle")}
        helperText={t("settings.appTitleHelp")}
        placeholder={t("app.name")}
      />
      <FormField
        control={form.control}
        name="lowStockThreshold"
        label={t("settings.lowStockThreshold")}
        helperText={t("settings.lowStockHelp")}
        number
      />
      <FormField
        control={form.control}
        name="refundWindowDays"
        label={t("settings.refundWindowDays")}
        helperText={t("settings.refundWindowDaysHelp")}
        number
      />
      <Box>
        <Button colorPalette="blue" onClick={onSubmit} loading={save.isPending}>
          {t("common.save")}
        </Button>
      </Box>
    </Stack>
  );
}
