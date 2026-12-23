import { Badge, Button, chakra, Link } from "@chakra-ui/react";
import { type Column, DataTable, icons, SettingsPage } from "@wargasipil/san-ui-kit";
import { notify } from "../../../lib/notify";
import { useMemo, useState } from "react";
import { useTranslation } from "react-i18next";
import { Link as RouterLink, useNavigate } from "react-router";

import type { Warehouse } from "@gen/warehouse_iface/v1/warehouse_pb";

import { WarehouseDialog } from "../../warehouses/parts/WarehouseDialog";
import { useCreateWarehouse } from "../../warehouses/queries";
import { useBranches } from "../queries";
import { K } from "./Controls";

type Col = "name" | "address";

// BranchesSection is Pengaturan ▸ Cabang: the shop's branches, which in
// Justmart are its warehouses (gudang), the main one marked. Tambah cabang
// opens the warehouse dialog and saves at once (not with the page's Simpan);
// a row opens the warehouse page (stock, access, transfers).
export function BranchesSection() {
  const { t } = useTranslation();
  const navigate = useNavigate();
  const q = useBranches();
  const create = useCreateWarehouse();
  const [adding, setAdding] = useState(false);
  const k = `${K}br.`;
  const rows = q.data?.rows ?? [];
  const columns = useMemo<Column<Warehouse, Col>[]>(
    () => [
      {
        key: "name",
        header: t(`${k}colName`),
        value: (w) => w.name,
        card: "title",
        cell: (w) => (
          <chakra.span display="inline-flex" alignItems="center" gap="2" fontWeight="medium">
            {w.name}
            {w.isDefault && (
              <Badge size="sm" colorPalette="brand" variant="subtle">
                {t(`${k}main`)}
              </Badge>
            )}
          </chakra.span>
        ),
      },
      { key: "address", header: t(`${k}colAddress`), value: (w) => w.address, cell: (w) => w.address || "–" },
    ],
    [t, k],
  );

  return (
    <SettingsPage.Card
      title={t(`${K}sec.branches`)}
      description={t(`${k}text`)}
      actions={
        <Button size="sm" variant="outline" onClick={() => setAdding(true)} data-testid="set-branch-add">
          <icons.add aria-hidden="true" />
          {t(`${k}add`)}
        </Button>
      }
    >
      <DataTable.Root<Warehouse, Col>
        rows={rows}
        columns={columns}
        rowKey={(w) => w.id}
        label={t(`${k}label`)}
        loading={q.isLoading}
        onRowClick={(w) => navigate(`/warehouses/${w.id}`)}
      >
        <DataTable.Table />
      </DataTable.Root>
      {q.data && q.data.total > rows.length && (
        <chakra.p textStyle="sm" color="ink.muted" mt="3">
          {t(`${k}more`, { n: q.data.total - rows.length })}{" "}
          <Link asChild color="brand.fg">
            <RouterLink to="/warehouses">{t(`${k}openAll`)}</RouterLink>
          </Link>
        </chakra.p>
      )}
      <WarehouseDialog
        open={adding}
        onOpenChange={(d) => setAdding(d.open)}
        onSave={async (form) => {
          const made = await create.mutateAsync(form);
          notify(t(`${k}added`, { name: made.name }), "success");
          return made;
        }}
      />
    </SettingsPage.Card>
  );
}
