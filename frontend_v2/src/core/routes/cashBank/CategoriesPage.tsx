import { chakra, IconButton, Input, Menu, Portal } from "@chakra-ui/react";
import { AppShell, type Column, DataTable, type DataTableGroups, EmptyState, FormDialog, icons, PageHeader, SanSkeleton, StatusBadge } from "@wargasipil/san-ui-kit";
import { notify } from "../../lib/notify";
import type { TFunction } from "i18next";
import { ArchiveIcon, ArchiveRestoreIcon, TagsIcon } from "lucide-react";
import { useMemo, useState } from "react";
import { useTranslation } from "react-i18next";
import { useNavigate } from "react-router";

import { QueryArea } from "../../app/QueryArea";
import { useCanWrite } from "./access";
import { K } from "./format";
import { checkCategoryName } from "./forms";
import type { CategoryKindName, MoneyCategory } from "./model";
import { FormField } from "./parts/FormField";
import { SegmentSwitch } from "./parts/SegmentSwitch";
import { type CategoryWrite, useCategoryWrite, useFinanceCategories } from "./queries";
import { errorText, showServerError } from "./serverErrors";
import { LIST } from "./useAccountActions";

type CategoryColumn = "name" | "status" | "actions";

const KINDS: readonly CategoryKindName[] = ["expense", "income"];

interface RowActions {
  rename(c: MoneyCategory): void;
  archive(c: MoneyCategory): void;
  restore(c: MoneyCategory): void;
}

// CategoryMenu is a category's "...": Ubah nama, then Arsipkan (it leaves the
// pickers; entries keep it) or Pulihkan.
function CategoryMenu({ c, actions }: { c: MoneyCategory; actions: RowActions }) {
  const { t } = useTranslation();
  return (
    <Menu.Root positioning={{ placement: "bottom-end" }}>
      <Menu.Trigger asChild>
        <IconButton variant="ghost" size="sm" color="brand.fg" aria-label={t(`${K}row.menu`, { name: c.name })}>
          <icons.more />
        </IconButton>
      </Menu.Trigger>
      <Portal>
        <Menu.Positioner>
          <Menu.Content minW="44">
            <Menu.Item value="rename" onSelect={() => actions.rename(c)}>
              <icons.edit />
              {t(`${K}categories.rename`)}
            </Menu.Item>
            <Menu.Separator />
            {c.active ? (
              <Menu.Item value="archive" color="red.fg" onSelect={() => actions.archive(c)}>
                <ArchiveIcon />
                {t(`${K}row.archive`)}
              </Menu.Item>
            ) : (
              <Menu.Item value="restore" onSelect={() => actions.restore(c)}>
                <ArchiveRestoreIcon />
                {t(`${K}row.restore`)}
              </Menu.Item>
            )}
          </Menu.Content>
        </Menu.Positioner>
      </Portal>
    </Menu.Root>
  );
}

function columnsOf(t: TFunction, actions: RowActions | null): Column<MoneyCategory, CategoryColumn>[] {
  const cols: Column<MoneyCategory, CategoryColumn>[] = [
    {
      key: "name",
      header: t(`${K}categories.name`),
      value: (c) => c.name,
      cell: (c) => (
        <chakra.span color={c.active ? "ink" : "ink.muted"} fontWeight="medium">
          {c.name}
        </chakra.span>
      ),
      card: "title",
    },
    {
      key: "status",
      header: t(`${K}categories.status`),
      cell: (c) => (
        <StatusBadge
          status={c.active ? "passed" : "skipped"}
          size="sm"
          label={c.active ? t(`${K}detail.active`) : t(`${K}detail.archived`)}
        />
      ),
      sortable: false,
      card: "badge",
      width: "9rem",
    },
  ];
  if (actions) {
    cols.push({ key: "actions", header: "", cell: (c) => <CategoryMenu c={c} actions={actions} />, sortable: false, card: "badge", width: "3.5rem" });
  }
  return cols;
}

interface DialogState {
  open: boolean;
  n: number;
  editing?: MoneyCategory;
  kind: CategoryKindName;
}

// CategoryDialog adds a category (Pengeluaran or Pemasukan, and its name) or
// renames one (the kind is fixed). The server refuses a name already used in
// the same list (finance.category_name_taken, on the name field).
function CategoryDialog({ state, onOpenChange }: { state: DialogState; onOpenChange(open: boolean): void }) {
  const { t } = useTranslation();
  const write = useCategoryWrite();
  const [kind, setKind] = useState<CategoryKindName>(state.editing?.kind ?? state.kind);
  const [name, setName] = useState(state.editing?.name ?? "");
  const [error, setError] = useState<string | undefined>();
  const editing = state.editing;
  return (
    <FormDialog
      open={state.open}
      onOpenChange={({ open }) => onOpenChange(open)}
      size="sm"
      title={t(editing ? `${K}categories.renameTitle` : `${K}categories.addTitle`)}
      saveLabel={t("common.save")}
      cancelLabel={t("common.cancel")}
      onSubmit={async () => {
        const found = checkCategoryName(name);
        setError(errorText(found, t));
        if (found) return false;
        const w: CategoryWrite = editing ? { op: "rename", id: editing.id, name: name.trim() } : { op: "create", kind, name: name.trim() };
        const saved = await write.mutateAsync(w);
        notify(t(editing ? `${K}categories.renamed` : `${K}categories.added`, { name: saved.name }), "success");
      }}
      onError={(err) => showServerError(err, { name: "name" }, (_, m) => setError(m), t)}
    >
      {!editing && (
        <FormField label={t(`${K}categories.kind`)} required>
          <SegmentSwitch<CategoryKindName>
            label={t(`${K}categories.kind`)}
            value={kind}
            onChange={setKind}
            options={KINDS.map((k) => ({ value: k, label: t(`${K}categories.group.${k}`) }))}
            size="md"
            full
          />
        </FormField>
      )}
      <FormField label={t(`${K}categories.name`)} required error={error}>
        <Input
          value={name}
          onChange={(e) => {
            setName(e.target.value);
            setError(undefined);
          }}
          placeholder={t(`${K}categories.namePlaceholder`)}
        />
      </FormField>
    </FormDialog>
  );
}

// CategoriesPage is "Kategori transaksi" (/cash-bank/categories, from the
// Kas & bank "..."): the categories Catat transaksi offers, under a heading
// per list (Pengeluaran, Pemasukan), archived ones too (marked). The owner
// adds (Tambah kategori), renames and archives or restores them (each row's
// "..."); Admin only reads. The shop starts with Listrik & air, Gaji, Sewa,
// Transport, Perlengkapan and Lain-lain for expenses, Lain-lain for income.
export default function CategoriesPage() {
  const { t } = useTranslation();
  const navigate = useNavigate();
  const canWrite = useCanWrite();
  const q = useFinanceCategories(true);
  const write = useCategoryWrite();
  const [dialog, setDialog] = useState<DialogState>({ open: false, n: 0, kind: "expense" });

  const actions = useMemo<RowActions | null>(() => {
    if (!canWrite) return null;
    const flip = async (c: MoneyCategory, op: "archive" | "restore") => {
      try {
        await write.mutateAsync({ op, id: c.id });
        notify(t(op === "archive" ? `${K}categories.archived` : `${K}categories.restored`, { name: c.name }), "success");
      } catch (err) {
        showServerError(err, {}, () => undefined, t);
      }
    };
    return {
      rename: (c) => setDialog((d) => ({ open: true, n: d.n + 1, editing: c, kind: c.kind })),
      archive: (c) => void flip(c, "archive"),
      restore: (c) => void flip(c, "restore"),
    };
  }, [canWrite, write, t]);
  const columns = useMemo(() => columnsOf(t, actions), [t, actions]);
  const groups = useMemo<DataTableGroups<MoneyCategory>>(
    () => ({ of: (c) => c.kind, order: KINDS, label: (k) => t(`${K}categories.group.${k}`) }),
    [t],
  );
  const add = { value: "add", label: t(`${K}categories.add`), icon: <icons.add />, onSelect: () => setDialog((d) => ({ open: true, n: d.n + 1, kind: "expense" })) };

  return (
    <AppShell.Page back={{ href: LIST, onClick: () => navigate(LIST) }}>
      <PageHeader.Root>
        <PageHeader.Back
          hideBelow="md"
          href={LIST}
          onClick={(e) => {
            e.preventDefault();
            navigate(LIST);
          }}
        >
          {t(`${K}detail.back`)}
        </PageHeader.Back>
        <PageHeader.Title>{t(`${K}categories.title`)}</PageHeader.Title>
        <PageHeader.Description>{t(`${K}categories.description`)}</PageHeader.Description>
        {canWrite && (
          <PageHeader.Actions>
            <AppShell.PageActions main={add} />
          </PageHeader.Actions>
        )}
      </PageHeader.Root>
      <QueryArea query={q} skeleton={<SanSkeleton shape="line" lines={6} />}>
        {(rows) => (
          <DataTable.Root<MoneyCategory, CategoryColumn>
            rows={rows}
            columns={columns}
            rowKey={(c) => c.id}
            groups={groups}
            label={t(`${K}categories.title`)}
          >
            <DataTable.Table
              empty={
                <EmptyState.Root size="md">
                  <EmptyState.Indicator>
                    <TagsIcon />
                  </EmptyState.Indicator>
                  <EmptyState.Title>{t(`${K}categories.empty`)}</EmptyState.Title>
                </EmptyState.Root>
              }
            />
          </DataTable.Root>
        )}
      </QueryArea>
      <CategoryDialog key={`category-${dialog.n}`} state={dialog} onOpenChange={(open) => setDialog((d) => ({ ...d, open }))} />
    </AppShell.Page>
  );
}
