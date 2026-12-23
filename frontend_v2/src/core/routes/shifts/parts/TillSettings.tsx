import { Badge, Button, chakra, HStack, Input } from "@chakra-ui/react";
import { type Column, DataTable, icons, SettingsPage } from "@wargasipil/san-ui-kit";
import { notify } from "../../../lib/notify";
import { useMemo, useState } from "react";
import { useTranslation } from "react-i18next";

import type { CashDrawer } from "@gen/pos_iface/v1/shift_pb";

import { serverFieldError } from "../../../lib/formErrors";
import { Toggle } from "../../settings/parts/Controls";
import { useDrawers, useSaveDrawer, useSetShiftSettings, useShiftSettings } from "../queries";
import { K } from "../words";

type Col = "name" | "state" | "actions";

// TillSection is Pengaturan ▸ Kasir & laci (card R4, every business type):
// "Wajib buka kasir" (ON = the Kasir is blocked until a drawer is open) and
// the drawers of the active warehouse (one per till PC). Both change at once,
// like Cabang and Satuan, not with the page's Simpan.
export function TillSection() {
  const { t } = useTranslation();
  const k = `${K}settings.`;
  const settings = useShiftSettings();
  const setSettings = useSetShiftSettings();
  const drawers = useDrawers(true);
  const save = useSaveDrawer();
  // The row being named: "new" for Tambah laci, a drawer id for Ubah.
  const [editing, setEditing] = useState<string | null>(null);
  const [name, setName] = useState("");
  const [error, setError] = useState<string>();

  const start = (id: string, current: string) => {
    setEditing(id);
    setName(current);
    setError(undefined);
  };
  const submit = async (d?: CashDrawer) => {
    try {
      await save.mutateAsync({ id: d?.id, name: name.trim(), active: d?.active ?? true });
      setEditing(null);
      notify(t(`${k}saved`), "success");
    } catch (err) {
      setError(serverFieldError(err).message);
    }
  };
  const toggle = async (d: CashDrawer) => {
    try {
      await save.mutateAsync({ id: d.id, name: d.name, active: !d.active });
    } catch (err) {
      notify(serverFieldError(err).message, "error");
    }
  };

  const nameEditor = (d?: CashDrawer) => (
    <HStack gap="2" w="full">
      <Input size="sm" autoFocus value={name} maxLength={40} onChange={(e) => setName(e.target.value)} aria-label={t(`${k}name`)} aria-invalid={!!error} data-testid="drawer-name" />
      <Button size="sm" colorPalette="brand" loading={save.isPending} onClick={() => void submit(d)} data-testid="drawer-save">
        {t(`${k}save`)}
      </Button>
      <Button size="sm" variant="ghost" onClick={() => setEditing(null)}>
        {t(`${k}cancel`)}
      </Button>
    </HStack>
  );

  const columns = useMemo<Column<CashDrawer, Col>[]>(
    () => [
      {
        key: "name",
        header: t(`${k}name`),
        card: "title",
        sortable: false,
        cell: (d) =>
          editing === d.id ? (
            nameEditor(d)
          ) : (
            <chakra.span display="inline-flex" alignItems="center" gap="2" fontWeight="medium">
              {d.name}
              {d.openShiftId && (
                <Badge size="sm" colorPalette="green" variant="subtle">
                  {t(`${k}openBy`, { who: d.openByName })}
                </Badge>
              )}
            </chakra.span>
          ),
      },
      {
        key: "state",
        header: t(`${k}active`),
        card: "badge",
        sortable: false,
        cell: (d) => (
          <Badge size="sm" colorPalette={d.active ? "green" : "gray"} variant="subtle">
            {d.active ? t(`${k}active`) : t(`${k}inactive`)}
          </Badge>
        ),
      },
      {
        key: "actions",
        header: "",
        card: "badge",
        sortable: false,
        width: "12rem",
        cell: (d) =>
          editing === d.id ? null : (
            <HStack gap="1" justify="end">
              <Button size="xs" variant="ghost" onClick={() => start(d.id, d.name)} data-testid={`drawer-rename-${d.name}`}>
                {t(`${k}rename`)}
              </Button>
              <Button size="xs" variant="ghost" disabled={!!d.openShiftId} onClick={() => void toggle(d)}>
                {d.active ? t(`${k}turnOff`) : t(`${k}turnOn`)}
              </Button>
            </HStack>
          ),
      },
    ],
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [t, k, editing, name, error, save.isPending],
  );

  return (
    <>
      <SettingsPage.Card title={t(`${k}section`)}>
        <SettingsPage.Row label={t(`${k}require`)} help={t(`${k}requireHint`)} labelId="set-require-shift" inline>
          <Toggle
            checked={settings.data ?? false}
            disabled={settings.isPending || setSettings.isPending}
            onChange={(v) => void setSettings.mutateAsync(v).then(() => notify(t(`${k}saved`), "success"))}
            labelledBy="set-require-shift"
          />
        </SettingsPage.Row>
      </SettingsPage.Card>
      <SettingsPage.Card
        title={t(`${k}drawers`)}
        description={t(`${k}drawersHint`)}
        actions={
          <Button size="sm" variant="outline" onClick={() => start("new", "")} data-testid="drawer-add">
            <icons.add aria-hidden="true" />
            {t(`${k}add`)}
          </Button>
        }
      >
        {editing === "new" && (
          <chakra.div mb="3" data-testid="drawer-new">
            {nameEditor()}
          </chakra.div>
        )}
        {error && (
          <chakra.p textStyle="sm" color="red.fg" mb="2" data-testid="drawer-error">
            {error}
          </chakra.p>
        )}
        <DataTable.Root<CashDrawer, Col> rows={drawers.data?.rows ?? []} columns={columns} rowKey={(d) => d.id} pageSize={1000} label={t(`${k}drawers`)}>
          <DataTable.Table />
        </DataTable.Root>
      </SettingsPage.Card>
    </>
  );
}
