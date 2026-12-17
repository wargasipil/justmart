import { NativeSelect } from "@chakra-ui/react";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { notify, SettingsPage } from "@wargasipil/san-ui-kit";
import { useTranslation } from "react-i18next";

import { warehouseClient } from "../../../lib/clients";
import { describeError, errorCode } from "../../../lib/errors";
import { useMyWarehouses } from "../../stock/queries";

const K = "v2.profile.";

// WarehouseCard is the user's own default warehouse (San, 2026-12-15: like the
// old Profil): saved on the SERVER, so it follows the user to every device,
// and limited to the warehouses they belong to (SetDefaultWarehouse refuses
// any other). It is where a session starts; the top bar's switch changes the
// warehouse for the session only. The owner sees and sets the same field for
// everyone in Pengguna. Shown only to users with more than one warehouse.
export function WarehouseCard() {
  const { t } = useTranslation();
  const qc = useQueryClient();
  const mine = useMyWarehouses();
  const list = mine.data ?? [];
  const save = useMutation({
    mutationFn: (warehouseId: string) => warehouseClient.setDefaultWarehouse({ userId: "", warehouseId }),
    onSuccess: () => qc.invalidateQueries({ queryKey: ["stock", "myWarehouses"] }),
    meta: { silentError: true },
  });
  if (list.length <= 1) return null;
  const current = list.find((w) => w.isDefault)?.id ?? "";

  return (
    <SettingsPage.Card title={t(`${K}warehouseCard`)} description={t(`${K}warehouseCardText`)} data-testid="prof-warehouse-card">
      <SettingsPage.Row label={t(`${K}warehouse`)} help={t(`${K}warehouseHelp`)} htmlFor="prof-warehouse">
        <NativeSelect.Root maxW={{ md: "22rem" }} disabled={save.isPending}>
          <NativeSelect.Field
            id="prof-warehouse"
            value={current}
            onChange={async (e) => {
              const id = e.currentTarget.value;
              try {
                await save.mutateAsync(id);
                notify(t(`${K}warehouseSaved`), "success");
              } catch (err) {
                notify.failed({ title: t(`${K}warehouseFailed`), description: describeError(err), code: errorCode(err), error: err });
              }
            }}
          >
            {current === "" && <option value="">—</option>}
            {list.map((w) => (
              <option key={w.id} value={w.id}>
                {w.code ? `${w.code} · ${w.name}` : w.name}
              </option>
            ))}
          </NativeSelect.Field>
          <NativeSelect.Indicator />
        </NativeSelect.Root>
      </SettingsPage.Row>
    </SettingsPage.Card>
  );
}
