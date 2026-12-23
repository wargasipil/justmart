import { Badge, Box, Button, Flex, HStack, IconButton, Input, Stack, Text } from "@chakra-ui/react";
import { confirm, SettingsPage } from "@wargasipil/san-ui-kit";
import { notify } from "../../../core/lib/notify";
import { CheckIcon, PencilIcon, PlusIcon, Trash2Icon, XIcon } from "lucide-react";
import { useEffect, useState } from "react";
import { useTranslation } from "react-i18next";

import type { DiningTable, TableArea } from "@gen/pos_iface/v1/table_pb";

import { serverFieldError } from "../../../core/lib/formErrors";
import { nextTableName } from "./model";
import { MT, useCreateArea, useCreateTable, useDeleteArea, useDeleteTable, useFloor, useSetTableSettings, useUpdateArea } from "./queries";

const S = `${MT}setup.`;

// fail: a setup write's error, said once (the hooks here do not toast).
function useFail() {
  const { t } = useTranslation();
  return (err: unknown) => notify.failed({ title: t(`${S}failed`), description: serverFieldError(err).message, error: err });
}

// TablesSection is Pengaturan > Meja & area (card R7, mockup resto_settings_1):
// the outlet's areas, the tables in each (name + seats; a simple grid, the
// drawn floor plan is a later card) and "Meja lama terbuka" (minutes before
// a taken table's card turns amber, 90 by default). Each change saves at
// once; a taken table or an area with tables cannot be deleted.
export function TablesSection() {
  const { t } = useTranslation();
  const fail = useFail();
  const floorQ = useFloor();
  const areas = floorQ.data?.areas ?? [];
  const tables = floorQ.data?.tables ?? [];
  const createArea = useCreateArea();
  const [newArea, setNewArea] = useState("");
  const setSettings = useSetTableSettings();
  const [minutes, setMinutes] = useState("");
  useEffect(() => {
    if (floorQ.data) setMinutes(String(floorQ.data.openTooLongMinutes));
  }, [floorQ.data]);

  const addArea = async () => {
    const name = newArea.trim();
    if (!name) return;
    try {
      await createArea.mutateAsync({ name });
      setNewArea("");
      notify(t(`${S}areaAdded`, { name }), "success");
    } catch (err) {
      fail(err);
    }
  };
  const saveMinutes = async () => {
    const n = Number(minutes);
    try {
      await setSettings.mutateAsync({ openTooLongMinutes: Number.isInteger(n) ? n : 0 });
      notify(t(`${S}saved`), "success");
    } catch (err) {
      fail(err);
    }
  };

  return (
    <>
      <SettingsPage.Card title={t(`${S}areasTitle`)} description={t(`${S}areasText`)}>
        <Stack gap="4" data-testid="setup-areas">
          {areas.map((a) => (
            <AreaBlock key={a.id} area={a} tables={tables.filter((x) => x.areaId === a.id)} allNames={tables.map((x) => x.name)} />
          ))}
          <HStack gap="2">
            <Input
              size="sm"
              maxW="16rem"
              value={newArea}
              placeholder={t(`${S}areaPlaceholder`)}
              aria-label={t(`${S}areaName`)}
              maxLength={40}
              onChange={(e) => setNewArea(e.currentTarget.value)}
              onKeyDown={(e) => {
                if (e.key === "Enter") void addArea();
              }}
              data-testid="setup-area-name"
            />
            <Button size="sm" variant="outline" onClick={() => void addArea()} loading={createArea.isPending} disabled={!newArea.trim()} data-testid="setup-area-add">
              <PlusIcon />
              {t(`${S}addArea`)}
            </Button>
          </HStack>
        </Stack>
      </SettingsPage.Card>
      <SettingsPage.Card title={t(`${S}longTitle`)} description={t(`${S}longText`)}>
        <SettingsPage.Row label={t(`${S}longLabel`)} help={t(`${S}longHelp`)} htmlFor="set-table-long">
          <HStack gap="2">
            <Input id="set-table-long" size="sm" maxW="6rem" inputMode="numeric" value={minutes} onChange={(e) => setMinutes(e.currentTarget.value)} data-testid="setup-long" />
            <Text textStyle="sm" color="ink.muted">
              {t(`${S}minutes`)}
            </Text>
            <Button size="sm" variant="outline" onClick={() => void saveMinutes()} loading={setSettings.isPending} disabled={minutes === String(floorQ.data?.openTooLongMinutes ?? "")} data-testid="setup-long-save">
              {t("common.save")}
            </Button>
          </HStack>
        </SettingsPage.Row>
      </SettingsPage.Card>
    </>
  );
}

// AreaBlock: an area (rename, delete when empty) and its tables.
function AreaBlock({ area, tables, allNames }: { area: TableArea; tables: DiningTable[]; allNames: string[] }) {
  const { t } = useTranslation();
  const fail = useFail();
  const update = useUpdateArea();
  const remove = useDeleteArea();
  const create = useCreateTable();
  const [editing, setEditing] = useState(false);
  const [name, setName] = useState(area.name);
  const [tableName, setTableName] = useState("");
  const [seats, setSeats] = useState("4");
  useEffect(() => setTableName(nextTableName(allNames)), [allNames.join("|")]); // eslint-disable-line react-hooks/exhaustive-deps

  const rename = async () => {
    try {
      await update.mutateAsync({ id: area.id, name });
      setEditing(false);
    } catch (err) {
      fail(err);
    }
  };
  const del = async () => {
    const ok = await confirm({ title: t(`${S}deleteAreaTitle`, { name: area.name }), description: t(`${S}deleteAreaText`), confirmLabel: t("common.delete"), destructive: true });
    if (!ok) return;
    try {
      await remove.mutateAsync({ id: area.id });
    } catch (err) {
      fail(err);
    }
  };
  const addTable = async () => {
    try {
      await create.mutateAsync({ areaId: area.id, name: tableName.trim(), seats: Number(seats) || 0 });
    } catch (err) {
      fail(err);
    }
  };

  return (
    <Box borderWidth="1px" borderColor="border" rounded="lg" p="3" data-testid={`setup-area-${area.name}`}>
      <Flex align="center" gap="2" mb="2">
        {editing ? (
          <>
            <Input size="sm" maxW="14rem" value={name} maxLength={40} onChange={(e) => setName(e.currentTarget.value)} aria-label={t(`${S}areaName`)} data-testid="setup-area-rename" />
            <IconButton size="xs" variant="ghost" aria-label={t("common.save")} onClick={() => void rename()}>
              <CheckIcon />
            </IconButton>
            <IconButton size="xs" variant="ghost" aria-label={t("common.cancel")} onClick={() => setEditing(false)}>
              <XIcon />
            </IconButton>
          </>
        ) : (
          <>
            <Text fontWeight="bold">{area.name}</Text>
            <Badge size="sm" variant="subtle">
              {t(`${S}tableCount`, { n: tables.length })}
            </Badge>
            <IconButton size="xs" variant="ghost" aria-label={t(`${S}renameArea`)} onClick={() => setEditing(true)} data-testid="setup-area-edit">
              <PencilIcon />
            </IconButton>
          </>
        )}
        <IconButton size="xs" variant="ghost" ms="auto" color="fg.error" aria-label={t(`${S}deleteArea`)} onClick={() => void del()} data-testid="setup-area-delete">
          <Trash2Icon />
        </IconButton>
      </Flex>
      <Flex gap="2" wrap="wrap" mb="2">
        {tables.map((x) => (
          <TableChip key={x.id} table={x} />
        ))}
      </Flex>
      <HStack gap="2">
        <Input size="sm" maxW="7rem" value={tableName} maxLength={20} onChange={(e) => setTableName(e.currentTarget.value)} aria-label={t(`${S}tableName`)} data-testid="setup-table-name" />
        <Input size="sm" maxW="5rem" inputMode="numeric" value={seats} onChange={(e) => setSeats(e.currentTarget.value)} aria-label={t(`${S}seats`)} data-testid="setup-table-seats" />
        <Text textStyle="xs" color="ink.muted">
          {t(`${S}seatsUnit`)}
        </Text>
        <Button size="sm" variant="outline" onClick={() => void addTable()} loading={create.isPending} disabled={!tableName.trim()} data-testid="setup-table-add">
          <PlusIcon />
          {t(`${S}addTable`)}
        </Button>
      </HStack>
    </Box>
  );
}

// TableChip: a table in the setup, deleted with its x (only while free).
function TableChip({ table }: { table: DiningTable }) {
  const { t } = useTranslation();
  const fail = useFail();
  const remove = useDeleteTable();
  const del = async () => {
    const ok = await confirm({ title: t(`${S}deleteTableTitle`, { name: table.name }), description: t(`${S}deleteTableText`), confirmLabel: t("common.delete"), destructive: true });
    if (!ok) return;
    try {
      await remove.mutateAsync({ id: table.id });
    } catch (err) {
      fail(err);
    }
  };
  return (
    <Flex align="center" gap="1" ps="2.5" pe="1" py="1" rounded="md" borderWidth="1px" borderColor={table.billCount > 0 ? "brand.solid" : "border"} data-testid={`setup-table-${table.name}`}>
      <Text fontWeight="semibold" textStyle="sm">
        {table.name}
      </Text>
      <Text textStyle="xs" color="ink.muted">
        {t(`${MT}seats`, { n: table.seats })}
      </Text>
      <IconButton size="2xs" variant="ghost" aria-label={t(`${S}deleteTable`, { name: table.name })} onClick={() => void del()} data-testid={`setup-table-delete-${table.name}`}>
        <XIcon />
      </IconButton>
    </Flex>
  );
}
