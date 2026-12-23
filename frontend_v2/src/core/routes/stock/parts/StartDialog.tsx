import { Checkbox, Input, Stack } from "@chakra-ui/react";
import { confirm, FormDialog } from "@wargasipil/san-ui-kit";
import { notify } from "../../../lib/notify";
import { useEffect, useState } from "react";
import { useTranslation } from "react-i18next";
import { useNavigate } from "react-router";

import { errorCode } from "../../../lib/errors";
import { serverFieldError } from "../../../lib/formErrors";
import { isDraftConflict, isoDay } from "../model/count";
import { useStartStocktake } from "../mutations";
import { openDraft } from "../queries";
import { FormField } from "./Fields";

export interface StartTarget {
  warehouseId: string;
  warehouseName: string;
}

// StartDialog is Mulai opname: the name ("Stok opname <date>" first) and
// whether every lot in stock goes on it, in the given warehouse. A second
// opname in a warehouse that has one running is refused by the server: the
// dialog closes and offers the running one instead. Started = its sheet.
export function StartDialog({ target, onClose }: { target: StartTarget | null; onClose(): void }) {
  const { t } = useTranslation();
  const navigate = useNavigate();
  const start = useStartStocktake();
  const [name, setName] = useState("");
  const [addAll, setAddAll] = useState(true);
  const [error, setError] = useState<string>();

  useEffect(() => {
    if (!target) return;
    setName(t("inventory.stocktake.defaultName", { date: isoDay() }));
    setAddAll(true);
    setError(undefined);
  }, [target, t]);

  const offerDraft = async (wh: StartTarget) => {
    const draft = await openDraft(wh.warehouseId);
    onClose();
    if (!draft) return;
    await confirm({
      title: t("v2.stock.st.draftTitle"),
      description: t("v2.stock.st.draftText", { warehouse: wh.warehouseName, name: draft.name }),
      confirmLabel: t("v2.stock.st.draftOpen"),
      cancelLabel: t("common.cancel"),
      onConfirm: () => navigate(`/inventory/stocktake/${draft.id}`),
    });
  };

  return (
    <FormDialog
      open={target !== null}
      onOpenChange={({ open }) => !open && onClose()}
      title={t("v2.stock.st.startTitle")}
      description={target ? t("v2.stock.st.startDescription", { warehouse: target.warehouseName }) : undefined}
      saveLabel={t("v2.stock.st.start")}
      cancelLabel={t("common.cancel")}
      onSubmit={async () => {
        if (!target) return false;
        if (!name.trim()) {
          setError(t("v2.stock.st.nameRequired"));
          return false;
        }
        try {
          const session = await start.mutateAsync({ warehouseId: target.warehouseId, name: name.trim(), addAll });
          notify(t("v2.stock.st.started", { name: session.name }), "success");
          onClose();
          navigate(`/inventory/stocktake/${session.id}`);
        } catch (err) {
          if (!isDraftConflict(err)) throw err;
          void offerDraft(target);
        }
      }}
      onError={(err) => notify.failed({ title: t("v2.saveFailed"), description: serverFieldError(err).message, code: errorCode(err), error: err })}
      data-testid="start-dialog"
    >
      <Stack gap="4">
        <FormField label={t("v2.stock.st.name")} required error={error}>
          <Input
            value={name}
            onChange={(e) => {
              setName(e.target.value);
              setError(undefined);
            }}
            data-testid="start-name"
          />
        </FormField>
        <Checkbox.Root checked={addAll} onCheckedChange={(e) => setAddAll(e.checked === true)}>
          <Checkbox.HiddenInput />
          <Checkbox.Control />
          <Checkbox.Label>
            {t("v2.stock.st.addAll")}
          </Checkbox.Label>
        </Checkbox.Root>
      </Stack>
    </FormDialog>
  );
}
