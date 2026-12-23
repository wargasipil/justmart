import { Button, chakra, Field, Flex, IconButton, Input, Tag } from "@chakra-ui/react";
import { confirm, FormDialog, icons, SettingsPage } from "@wargasipil/san-ui-kit";
import { notify } from "../../../lib/notify";
import { Trash2Icon } from "lucide-react";
import { useState } from "react";
import { useTranslation } from "react-i18next";

import type { UnitBase } from "@gen/unit_iface/v1/unit_pb";

import { errorCode } from "../../../lib/errors";
import { serverFieldError } from "../../../lib/formErrors";
import { Pager } from "../../transfers/parts/Pager";
import { checkBase, checkDerivative } from "../model";
import { UNIT_PAGE, useArchiveBase, useArchiveDerivative, useCreateBase, useCreateDerivative, useUnits } from "../queries";
import { K } from "./Controls";

// UnitsSection is Pengaturan ▸ Satuan: the unit catalog (the old Settings ▸
// Units). Each base unit is a row with its packs as tags (×n of the base);
// a tag's × archives that pack, the bin archives the base, "Tambah turunan"
// opens a small dialog. A new base is added from the field at the bottom.
// Every change is saved at once (not with the page's Simpan).
export function UnitsSection() {
  const { t } = useTranslation();
  const k = `${K}un.`;
  const [page, setPage] = useState(0);
  const q = useUnits(page);
  const createBase = useCreateBase();
  const archiveBase = useArchiveBase();
  const archiveDeriv = useArchiveDerivative();
  const [draft, setDraft] = useState("");
  const [draftError, setDraftError] = useState<string | undefined>();
  // The server's refusal of the new name (typed: "Nama tablet sudah dipakai tablet").
  const [draftServer, setDraftServer] = useState<string | undefined>();
  const [adding, setAdding] = useState<UnitBase | null>(null);
  const rows = q.data?.rows ?? [];

  const addBase = async () => {
    const err = checkBase(draft);
    setDraftError(err);
    if (err) return;
    try {
      await createBase.mutateAsync(draft);
    } catch (e) {
      const fe = serverFieldError(e);
      if (fe.field === "name") setDraftServer(fe.message);
      else notify.failed({ title: t("v2.saveFailed"), description: fe.message, code: errorCode(e), error: e });
      return;
    }
    notify(t(`${k}added`, { name: draft.trim() }), "success");
    setDraft("");
  };

  const archive = (name: string, run: () => Promise<unknown>) =>
    void confirm({
      title: t(`${k}askArchive`, { name }),
      description: t(`${k}askArchiveText`),
      destructive: true,
      confirmLabel: t("common.archive"),
      onConfirm: async () => {
        await run();
        notify(t(`${k}archived`, { name }), "success");
      },
    });

  return (
    <SettingsPage.Card title={t(`${K}sec.units`)} description={t(`${k}text`)}>
      {q.data && rows.length === 0 && (
        <chakra.p textStyle="sm" color="ink.muted" py="2">
          {t(`${k}empty`)}
        </chakra.p>
      )}
      {rows.map((b) => (
        <SettingsPage.Row
          key={b.id}
          label={b.name}
          help={b.derivatives.length === 0 ? t(`${k}noDerivatives`) : undefined}
          labelId={`set-unit-${b.id}`}
        >
          <Flex align="center" gap="2" flexWrap="wrap" w="full">
            {b.derivatives.map((d) => (
              <Tag.Root key={d.id} size="lg" variant="surface">
                <Tag.Label>
                  {d.name} · {t(`${k}factorOf`, { n: d.factor.toString(), base: b.name })}
                </Tag.Label>
                <Tag.EndElement>
                  <Tag.CloseTrigger
                    aria-label={t(`${k}archive`, { name: d.name })}
                    onClick={() => archive(d.name, () => archiveDeriv.mutateAsync(d.id))}
                  />
                </Tag.EndElement>
              </Tag.Root>
            ))}
            <Button size="xs" variant="outline" onClick={() => setAdding(b)}>
              <icons.add aria-hidden="true" />
              {t(`${k}addDerivative`)}
            </Button>
            <IconButton
              size="xs"
              variant="ghost"
              ml="auto"
              aria-label={t(`${k}archive`, { name: b.name })}
              onClick={() => archive(b.name, () => archiveBase.mutateAsync(b.id))}
            >
              <Trash2Icon />
            </IconButton>
          </Flex>
        </SettingsPage.Row>
      ))}
      <Pager page={page} pageSize={UNIT_PAGE} total={q.data?.total ?? 0} onPageChange={setPage} />
      <SettingsPage.Row label={t(`${k}newBase`)} help={t(`${k}newBaseHelp`)} htmlFor="set-unit-new" error={draftError ? t(`${K}${draftError}`) : draftServer}>
        <Flex gap="2" w="full" maxW={{ md: "22rem" }}>
          <Input
            id="set-unit-new"
            value={draft}
            placeholder={t(`${k}basePlaceholder`)}
            aria-invalid={draftError || draftServer ? true : undefined}
            onChange={(e) => {
              setDraft(e.currentTarget.value);
              setDraftError(undefined);
              setDraftServer(undefined);
            }}
            onKeyDown={(e) => {
              if (e.key === "Enter") {
                e.preventDefault();
                void addBase();
              }
            }}
          />
          <Button variant="outline" loading={createBase.isPending} onClick={() => void addBase()}>
            <icons.add aria-hidden="true" />
            {t(`${k}add`)}
          </Button>
        </Flex>
      </SettingsPage.Row>
      <DerivativeDialog base={adding} onClose={() => setAdding(null)} />
    </SettingsPage.Card>
  );
}

// DerivativeDialog adds a pack to a base unit: its name and how many base
// units it holds (more than 1).
function DerivativeDialog({ base, onClose }: { base: UnitBase | null; onClose(): void }) {
  const { t } = useTranslation();
  const k = `${K}un.`;
  const create = useCreateDerivative();
  const [errors, setErrors] = useState<{ name?: string; factor?: string }>({});
  // The server's refusal on a field, already in the user's language.
  const [server, setServer] = useState<{ name?: string; factor?: string }>({});
  return (
    <FormDialog
      key={base?.id ?? "closed"}
      open={base !== null}
      onOpenChange={(d) => {
        if (!d.open) {
          setErrors({});
          setServer({});
          onClose();
        }
      }}
      size="sm"
      title={t(`${k}addDerivative`)}
      description={base?.name}
      saveLabel={t(`${k}add`)}
      cancelLabel={t("common.cancel")}
      onSubmit={async ({ data }) => {
        const name = String(data.get("name") ?? "");
        const factor = String(data.get("factor") ?? "");
        const found = checkDerivative(name, factor);
        setErrors(found);
        setServer({});
        if (found.name || found.factor || !base) return false;
        try {
          await create.mutateAsync({ baseUnitId: base.id, name, factor: BigInt(factor.trim()) });
        } catch (err) {
          const fe = serverFieldError(err);
          if (fe.field === "name" || fe.field === "factor") setServer({ [fe.field]: fe.message });
          else notify.failed({ title: t("v2.saveFailed"), description: fe.message, code: errorCode(err), error: err });
          return false;
        }
        notify(t(`${k}added`, { name: name.trim() }), "success");
      }}
    >
      <Field.Root invalid={!!errors.name || !!server.name}>
        <Field.Label>{t(`${k}derivName`)}</Field.Label>
        <Input name="name" placeholder={t(`${k}derivPlaceholder`)} />
        <Field.ErrorText>{errors.name ? t(`${K}${errors.name}`) : server.name}</Field.ErrorText>
      </Field.Root>
      <Field.Root invalid={!!errors.factor || !!server.factor}>
        <Field.Label>{t(`${k}factor`)}</Field.Label>
        <Input name="factor" inputMode="numeric" placeholder="10" />
        <Field.HelperText>{base ? t(`${k}factorOf`, { n: "n", base: base.name }) : null}</Field.HelperText>
        <Field.ErrorText>{errors.factor ? t(`${K}${errors.factor}`) : server.factor}</Field.ErrorText>
      </Field.Root>
    </FormDialog>
  );
}
