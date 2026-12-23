import { confirm } from "@wargasipil/san-ui-kit";
import { notify } from "../../../core/lib/notify";
import { useTranslation } from "react-i18next";
import { useNavigate } from "react-router";

import { Role } from "@gen/auth_iface/v1/policy_pb";
import type { Prescription } from "@gen/prescription_iface/v1/prescription_pb";

import { useAuth } from "../../../core/lib/auth";
import { serverFieldError } from "../../../core/lib/formErrors";
import { hasRole } from "../../../core/lib/roles";
import { K, type RxActions } from "./parts/rows";
import { useVoidRx } from "./queries";

export const LIST = "/prescriptions";

// Who may write prescriptions (CreatePrescription / Update / Void in the
// proto): the owner, the admin and the apoteker. The cashier reads and fills.
export const RX_WRITERS = [Role.OWNER, Role.PHARMACIST, Role.APOTEKER] as const;

// fillHref opens the cashier with the prescription attached (the cashier
// attaches it and takes its patient as the customer).
export const fillHref = (id: string) => `/pos?attachRx=${encodeURIComponent(id)}`;

export function useRxActions(): RxActions {
  const { t } = useTranslation();
  const navigate = useNavigate();
  const { user } = useAuth();
  const voidRx = useVoidRx();
  return {
    canWrite: hasRole(user?.role, RX_WRITERS),
    open: (r: Prescription) => navigate(`${LIST}/${r.id}`),
    fill: (r: Prescription) => navigate(fillHref(r.id)),
    edit: (r: Prescription) => navigate(`${LIST}/${r.id}/edit`),
    cancel: async (r: Prescription) => {
      const ok = await confirm({
        title: t(`${K}cancelTitle`, { no: r.rxNo }),
        description: t(`${K}cancelText`),
        confirmLabel: t(`${K}cancel`),
        destructive: true,
        onConfirm: async () => {
          try {
            await voidRx.mutateAsync(r.id);
          } catch (err) {
            throw new Error(serverFieldError(err).message);
          }
        },
      });
      if (ok) notify(t(`${K}cancelled`, { no: r.rxNo }), "success");
    },
  };
}
