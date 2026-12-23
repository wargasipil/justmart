import { Input, RadioGroup, Stack, Text } from "@chakra-ui/react";
import { FormDialog } from "@wargasipil/san-ui-kit";
import { notify } from "../../../lib/notify";
import { useEffect, useState } from "react";
import { useTranslation } from "react-i18next";

import type { StocktakeLine } from "@gen/stocktake_iface/v1/stocktake_pb";

import { errorCode } from "../../../lib/errors";
import { serverFieldError } from "../../../lib/formErrors";
import { num, useLang } from "../format";
import { type Disposition, dispositionChoices, dispositionProblem, diffOf } from "../model/count";
import { useSetDisposition } from "../mutations";
import { FormField, KindSelect } from "./Fields";

// DispositionDialog is what happens to a shortage at the finish: a stock
// adjustment, or a write-off with its reason (and a note). A surplus never
// gets here: it is always an adjustment.
export function DispositionDialog({ sessionId, line, onClose }: { sessionId: string; line: StocktakeLine | null; onClose(): void }) {
  const { t } = useTranslation();
  const lang = useLang();
  const save = useSetDisposition(sessionId);
  const [disposition, setDisposition] = useState<Disposition>("ADJUSTMENT");
  const [kind, setKind] = useState("");
  const [note, setNote] = useState("");
  const [error, setError] = useState<string>();
  const variance = line ? (diffOf(line) ?? 0) : 0;

  useEffect(() => {
    if (!line) return;
    setDisposition(line.disposition === "WRITE_OFF" ? "WRITE_OFF" : "ADJUSTMENT");
    setKind(line.writeOffKind);
    setNote(line.dispositionNote);
    setError(undefined);
  }, [line]);

  return (
    <FormDialog
      open={line !== null}
      onOpenChange={({ open }) => !open && onClose()}
      title={line ? t("v2.stock.disp.title", { batch: line.batchNumber }) : ""}
      description={
        line
          ? t("v2.stock.disp.description", {
              name: line.productName,
              system: num(line.expectedQty, lang),
              counted: num(line.countedQty, lang),
              diff: variance > 0 ? `+${variance}` : `${variance}`,
            })
          : undefined
      }
      saveLabel={t("v2.stock.disp.save")}
      cancelLabel={t("common.cancel")}
      onSubmit={async () => {
        if (!line) return false;
        const problem = dispositionProblem(disposition, kind, variance);
        if (problem) {
          setError(t(`v2.stock.disp.${problem}`));
          return false;
        }
        await save.mutateAsync({
          lineId: line.id,
          disposition,
          writeOffKind: disposition === "WRITE_OFF" ? kind : "",
          dispositionNote: note.trim(),
        });
        onClose();
      }}
      onError={(err) => notify.failed({ title: t("v2.saveFailed"), description: serverFieldError(err).message, code: errorCode(err), error: err })}
      data-testid="disposition-dialog"
    >
      <Stack gap="4">
        <RadioGroup.Root value={disposition} onValueChange={(e) => setDisposition(e.value as Disposition)}>
          <Stack gap="3">
            {dispositionChoices(variance).map((d) => {
              const key = d === "WRITE_OFF" ? "writeOff" : "adjustment";
              return (
                <RadioGroup.Item key={d} value={d} alignItems="flex-start">
                  <RadioGroup.ItemHiddenInput />
                  <RadioGroup.ItemIndicator />
                  <RadioGroup.ItemText>
                    {t(`v2.stock.disp.${key}`)}
                    <Text textStyle="xs" color="ink.muted" fontWeight="normal">
                      {t(`v2.stock.disp.${key}Hint`)}
                    </Text>
                  </RadioGroup.ItemText>
                </RadioGroup.Item>
              );
            })}
          </Stack>
        </RadioGroup.Root>
        {disposition === "WRITE_OFF" && (
          <FormField label={t("v2.stock.disp.kind")} required error={error}>
            <KindSelect
              value={kind}
              empty
              onChange={(v) => {
                setKind(v);
                setError(undefined);
              }}
            />
          </FormField>
        )}
        <FormField label={t("v2.stock.disp.note")}>
          <Input value={note} onChange={(e) => setNote(e.target.value)} />
        </FormField>
      </Stack>
    </FormDialog>
  );
}
