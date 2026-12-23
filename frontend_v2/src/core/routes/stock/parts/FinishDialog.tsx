import { Alert, chakra, Stack, Table } from "@chakra-ui/react";
import { FormDialog } from "@wargasipil/san-ui-kit";
import { notify } from "../../../lib/notify";
import { useTranslation } from "react-i18next";

import type { StocktakeLine, StocktakeSession } from "@gen/stocktake_iface/v1/stocktake_pb";

import { errorCode } from "../../../lib/errors";
import { serverFieldError } from "../../../lib/formErrors";
import { num, useLang } from "../format";
import { differences, diffOf, finishBlockers, progressOf } from "../model/count";
import { dispositionText } from "./countColumns";

const signed = (n: number) => (n > 0 ? `+${n}` : `${n}`);

export interface FinishDialogProps {
  open: boolean;
  session: StocktakeSession;
  lines: readonly StocktakeLine[];
  onClose(): void;
  onFinish(): Promise<unknown>;
}

// FinishDialog is the last look before an opname closes (kit stock example
// FinishDialog): every difference with its action, a warning for the lines
// not counted (they keep the system's stock), the lines that would be
// refused (a write-off on a surplus or without a reason: fix first) and the
// solid "Sesuaikan stok".
export function FinishDialog({ open, session, lines, onClose, onFinish }: FinishDialogProps) {
  const { t } = useTranslation();
  const lang = useLang();
  const diffs = differences(lines);
  const blockers = finishBlockers(lines);
  const todo = progressOf(lines).todo;
  return (
    <FormDialog
      open={open}
      onOpenChange={({ open: o }) => !o && onClose()}
      title={t("v2.stock.fin.title", { name: session.name })}
      description={t("v2.stock.fin.description", { warehouse: session.warehouseName })}
      saveLabel={t("v2.stock.fin.confirm")}
      cancelLabel={t("common.cancel")}
      summary={{ label: t("v2.stock.fin.lines"), value: num(diffs.length, lang) }}
      size="lg"
      onSubmit={async () => {
        if (blockers.length > 0) return false;
        await onFinish();
      }}
      onError={(err) => notify.failed({ title: t("v2.saveFailed"), description: serverFieldError(err).message, code: errorCode(err), error: err })}
      data-testid="finish-dialog"
    >
      <Stack gap="4">
        {blockers.length > 0 && (
          <Alert.Root status="error" size="sm">
            <Alert.Indicator />
            <Alert.Content>
              <Alert.Title>{t("v2.stock.fin.blocked", { n: num(blockers.length, lang) })}</Alert.Title>
              <Alert.Description>{t("v2.stock.fin.blockedHint")}</Alert.Description>
            </Alert.Content>
          </Alert.Root>
        )}
        {todo > 0 && (
          <Alert.Root status="warning" size="sm">
            <Alert.Indicator />
            <Alert.Content>
              <Alert.Title>{t("v2.stock.fin.todo", { n: num(todo, lang) })}</Alert.Title>
              <Alert.Description>{t("v2.stock.fin.todoHint")}</Alert.Description>
            </Alert.Content>
          </Alert.Root>
        )}
        <chakra.div fontWeight="semibold">{t("v2.stock.fin.diffs", { n: num(diffs.length, lang) })}</chakra.div>
        {diffs.length === 0 ? (
          <chakra.div color="ink.muted">{t("v2.stock.fin.none")}</chakra.div>
        ) : (
          <Table.ScrollArea maxH={{ md: "72" }} borderWidth="1px" rounded="md">
            <Table.Root size="sm" stickyHeader data-testid="finish-diffs">
              <Table.Header>
                <Table.Row>
                  <Table.ColumnHeader>{t("v2.stock.bat.col.product")}</Table.ColumnHeader>
                  <Table.ColumnHeader textAlign="end" hideBelow="md">
                    {t("v2.stock.cnt.col.system")}
                  </Table.ColumnHeader>
                  <Table.ColumnHeader textAlign="end">{t("v2.stock.cnt.col.counted")}</Table.ColumnHeader>
                  <Table.ColumnHeader textAlign="end">{t("v2.stock.cnt.col.diff")}</Table.ColumnHeader>
                  <Table.ColumnHeader hideBelow="md">{t("v2.stock.cnt.col.action")}</Table.ColumnHeader>
                </Table.Row>
              </Table.Header>
              <Table.Body>
                {diffs.map((l) => (
                  <Table.Row key={l.id} bg={blockers.includes(l) ? "red.subtle" : undefined}>
                    <Table.Cell>
                      {l.productName}
                      <chakra.div textStyle="xs" color="ink.muted">
                        <chakra.span fontFamily="mono">{l.batchNumber}</chakra.span>
                        <chakra.span hideFrom="md">{` · ${dispositionText(l, t)}`}</chakra.span>
                      </chakra.div>
                    </Table.Cell>
                    <Table.Cell textAlign="end" hideBelow="md">
                      {num(l.expectedQty, lang)}
                    </Table.Cell>
                    <Table.Cell textAlign="end">{num(l.countedQty, lang)}</Table.Cell>
                    <Table.Cell textAlign="end" color="red.fg" fontWeight="semibold">
                      {signed(diffOf(l) ?? 0)}
                    </Table.Cell>
                    <Table.Cell hideBelow="md">{dispositionText(l, t)}</Table.Cell>
                  </Table.Row>
                ))}
              </Table.Body>
            </Table.Root>
          </Table.ScrollArea>
        )}
      </Stack>
    </FormDialog>
  );
}
