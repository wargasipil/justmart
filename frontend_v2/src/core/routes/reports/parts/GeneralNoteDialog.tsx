import { Textarea } from "@chakra-ui/react";
import { FormDialog } from "@wargasipil/san-ui-kit";
import { notify } from "../../../lib/notify";
import { useState } from "react";
import { useTranslation } from "react-i18next";

import type { StatementSettings } from "@gen/finance_iface/v1/statement_pb";

import { errorCode } from "../../../lib/errors";
import { serverFieldError } from "../../../lib/formErrors";
import { FormField } from "../../cashBank/parts/FormField";
import { useSaveStatementSettings } from "../queries";

// GENERAL_MAX mirrors the server's limit on the CaLK's general text
// (statement.text_too_long).
export const GENERAL_MAX = 4000;

export interface GeneralNoteDialogProps {
  open: boolean;
  onOpenChange(details: { open: boolean }): void;
  settings: StatementSettings;
}

// GeneralNoteDialog (the owner) edits CaLK note 1 "Umum": free text about the
// business; empty = the built-in template (name, period, address, NPWP). It
// saves the whole statement settings with only this text changed.
export function GeneralNoteDialog({ open, onOpenChange, settings }: GeneralNoteDialogProps) {
  const { t } = useTranslation();
  const save = useSaveStatementSettings();
  const [text, setText] = useState(settings.calkGeneral);
  const [error, setError] = useState<string | undefined>();
  const K = "v2.reports.calk.general.";
  return (
    <FormDialog
      open={open}
      onOpenChange={onOpenChange}
      title={t(`${K}editTitle`)}
      description={t(`${K}editDescription`)}
      saveLabel={t("common.save")}
      cancelLabel={t("common.cancel")}
      onSubmit={async () => {
        await save.mutateAsync({ ...settings, calkGeneral: text.trim() });
        notify(t(`${K}saved`), "success");
      }}
      onError={(err) => {
        const fe = serverFieldError(err);
        if (fe.field === "calkGeneral") setError(fe.message);
        else notify.failed({ title: t("v2.saveFailed"), description: fe.message, code: errorCode(err), error: err });
      }}
    >
      <FormField label={t(`${K}field`)} error={error}>
        <Textarea
          value={text}
          maxLength={GENERAL_MAX}
          rows={6}
          placeholder={t(`${K}placeholder`)}
          onChange={(e) => {
            setText(e.target.value);
            setError(undefined);
          }}
        />
      </FormField>
    </FormDialog>
  );
}
