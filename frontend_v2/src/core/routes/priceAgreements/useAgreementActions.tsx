import { confirm } from "@wargasipil/san-ui-kit";
import { notify } from "../../lib/notify";
import { useState } from "react";
import { useTranslation } from "react-i18next";

import type { PriceAgreement } from "@gen/inventory_iface/v1/price_agreement_pb";

import { serverFieldError } from "../../lib/formErrors";
import { EditDialog } from "./parts/EditDialog";
import type { AgrActions } from "./parts/RowMenu";
import { useArchiveAgreement, useUnarchiveAgreement } from "./queries";
import { K } from "./words";

// useAgreementActions holds what a row's "..." does: Ubah (EditDialog),
// Arsipkan (asks first) and Pulihkan. `dialogs` is rendered once by the page.
// names gives a row's product and supplier names for the texts.
export function useAgreementActions(names: (a: PriceAgreement) => { product: string; supplier: string }) {
  const { t } = useTranslation();
  const archive = useArchiveAgreement();
  const unarchive = useUnarchiveAgreement();
  const [edit, setEdit] = useState<{ open: boolean; a?: PriceAgreement; n: number }>({ open: false, n: 0 });

  const actions: AgrActions = {
    edit: (a) => setEdit((e) => ({ open: true, a, n: e.n + 1 })),
    archive: async (a) => {
      const { product } = names(a);
      const ok = await confirm({
        title: t("inventory.priceAgreements.archiveTitle"),
        description: t("inventory.priceAgreements.archiveBody"),
        confirmLabel: t(`${K}row.archive`),
        cancelLabel: t("common.cancel"),
        destructive: true,
        onConfirm: async () => {
          try {
            await archive.mutateAsync(a.id);
          } catch (err) {
            // the confirm's failure toast prints the message: translate the token
            throw new Error(serverFieldError(err).message);
          }
        },
      });
      if (ok) notify(t(`${K}row.archived`, { name: product }), "success");
    },
    restore: async (a) => {
      try {
        await unarchive.mutateAsync(a.id);
        notify(t(`${K}row.restored`, { name: names(a).product }), "success");
      } catch {
        // price_agreement.exists (another active one took its place): the global toast says it
      }
    },
  };

  const dialogs = edit.a ? (
    <EditDialog
      key={`edit-${edit.n}`}
      a={edit.a}
      name={names(edit.a).product}
      supplier={names(edit.a).supplier}
      open={edit.open}
      onOpenChange={({ open }) => setEdit((e) => ({ ...e, open }))}
    />
  ) : null;

  return { actions, dialogs };
}
