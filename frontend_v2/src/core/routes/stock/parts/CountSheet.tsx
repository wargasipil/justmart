import { Alert, Box, Button, HStack, IconButton, Menu, Portal, useBreakpointValue } from "@chakra-ui/react";
import { AppShell, confirm, icons, PageHeader, StatusBadge } from "@wargasipil/san-ui-kit";
import { notify } from "../../../lib/notify";
import { CheckIcon, ListPlusIcon, PackagePlusIcon, XCircleIcon } from "lucide-react";
import { useEffect, useMemo, useState } from "react";
import { useTranslation } from "react-i18next";
import { useNavigate } from "react-router";

import type { StocktakeLine, StocktakeSession } from "@gen/stocktake_iface/v1/stocktake_pb";

import { serverFieldError } from "../../../lib/formErrors";
import { clock, num, unixDate, useLang } from "../format";
import { isReadOnly, type LineState, progressOf, statusBadge } from "../model/count";
import { useAddAllToCount, useCompleteStocktake, useRemoveLine, useVoidStocktake } from "../mutations";
import { AddLotsDialog } from "./AddLotsDialog";
import { useUserRefs } from "../queries";
import { inputId } from "./CountInput";
import type { LineActions } from "./countColumns";
import { CountTable } from "./CountTable";
import { CountProgress, ScanBox } from "./CountTop";
import { DispositionDialog } from "./DispositionDialog";
import { FinishDialog } from "./FinishDialog";
import { PhoneCount } from "./PhoneCount";
import { useCountEdit } from "./useCountEdit";
import { DOCUMENT_WIDTH } from "../../../app/pageWidth";

const LIST = "/inventory/stocktake";

// CountSheet is one opname (kit stock example CountSheet): back to the list,
// the title with its state, where/when/who, the progress, the big scan box,
// then on desktop the lines in a table and on phones the scanned item open
// big with the ones just counted below. Numbers save as they are entered;
// Jeda goes back to the list, Selesaikan opname shows the summary first,
// "..." Batalkan opname. Finished or cancelled: read-only.
export function CountSheet({ session, lines }: { session: StocktakeSession; lines: readonly StocktakeLine[] }) {
  const { t } = useTranslation();
  const lang = useLang();
  const navigate = useNavigate();
  const phone = useBreakpointValue({ base: true, md: false }, { ssr: false }) ?? false;
  const readOnly = isReadOnly(session.status);
  const { edit, view, touched, flush } = useCountEdit(session.id, lines);
  const progress = useMemo(() => progressOf(view), [view]);
  const [quick, setQuick] = useState<LineState>(readOnly ? "diff" : "todo");
  const [scanned, setScanned] = useState<string[]>([]);
  const [page, setPage] = useState(1);
  const [focus, setFocus] = useState<{ id: string; n: number } | null>(null);
  const [disposing, setDisposing] = useState<StocktakeLine | null>(null);
  const [finishing, setFinishing] = useState(false);
  const by = useUserRefs([session.createdBy])?.get(session.createdBy);
  const complete = useCompleteStocktake();
  const voidIt = useVoidStocktake();
  const remove = useRemoveLine(session.id);
  const addAll = useAddAllToCount(session.id, session.warehouseId);
  const [adding, setAdding] = useState<{ query: string } | null>(null);
  const [pending, setPending] = useState<string[]>([]);
  const byId = useMemo(() => new Map(view.map((l) => [l.id, l])), [view]);

  // A scan: the line goes on top (first page), its field gets the focus; on
  // phones the item open before it is saved first.
  const found = (l: StocktakeLine) => {
    if (scanned[0] && scanned[0] !== l.id) edit.onCommit(scanned[0]);
    setScanned((s) => [l.id, ...s.filter((k) => k !== l.id)]);
    setPage(1);
    setFocus((f) => ({ id: l.id, n: (f?.n ?? 0) + 1 }));
  };
  useEffect(() => {
    if (!focus) return;
    const line = byId.get(focus.id);
    const timer = setTimeout(() => line && document.getElementById(inputId(line))?.focus(), 0);
    return () => clearTimeout(timer);
    // only a new scan moves the focus, not typing
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [focus]);

  // Lots just added: their line is opened like a scan once the sheet has it.
  useEffect(() => {
    if (pending.length === 0) return;
    const line = view.find((l) => l.batchId === pending[0]);
    if (!line) return;
    setPending([]);
    setQuick("todo");
    found(line);
    // only when new lines arrive
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [view, pending]);

  const addAllLots = () =>
    void confirm({
      title: t("v2.stock.cnt.addAllTitle"),
      description: t("v2.stock.cnt.addAllText", { warehouse: session.warehouseName }),
      confirmLabel: t("v2.stock.cnt.addAll"),
      cancelLabel: t("common.cancel"),
      onConfirm: async () => {
        let res;
        try {
          res = await addAll.mutateAsync();
        } catch (err) {
          throw new Error(serverFieldError(err).message);
        }
        notify(t("v2.stock.cnt.added", { count: res.addedCount }), "success", res.skippedCount ? t("v2.stock.cnt.addedSkipped", { count: res.skippedCount }) : undefined);
      },
    });
  const addLots = () => setAdding({ query: "" });

  const pause = () => {
    flush();
    notify(t("v2.stock.cnt.pause"), "info", t("v2.stock.cnt.saved"));
    navigate(LIST);
  };
  const finish = () => {
    flush();
    setFinishing(true);
  };
  const cancelCount = () =>
    void confirm({
      title: t("v2.stock.cnt.voidTitle", { name: session.name }),
      description: t("v2.stock.cnt.voidText"),
      confirmLabel: t("v2.stock.cnt.voidConfirm"),
      cancelLabel: t("common.cancel"),
      destructive: true,
      onConfirm: async () => {
        try {
          await voidIt.mutateAsync(session.id);
        } catch (err) {
          throw new Error(serverFieldError(err).message);
        }
        notify(t("v2.stock.cnt.voided", { name: session.name }), "success");
        navigate(LIST);
      },
    });
  const actions: LineActions = {
    disposition: setDisposing,
    remove: (l) =>
      void confirm({
        title: t("v2.stock.cnt.removeTitle", { name: l.productName, batch: l.batchNumber }),
        description: t("v2.stock.cnt.removeText"),
        confirmLabel: t("v2.stock.cnt.remove"),
        cancelLabel: t("common.cancel"),
        destructive: true,
        onConfirm: async () => {
          try {
            await remove.mutateAsync(l.id);
          } catch (err) {
            throw new Error(serverFieldError(err).message);
          }
        },
      }),
  };

  const current = scanned.length > 0 ? byId.get(scanned[0]!) : undefined;
  const recent = scanned
    .slice(1)
    .map((k) => byId.get(k))
    .filter((l): l is StocktakeLine => l !== undefined && l.counted)
    .slice(0, 6);
  const title = t("v2.stock.cnt.title", { name: session.name });
  const vars = { warehouse: session.warehouseName, date: unixDate(session.createdAt, lang), time: clock(session.createdAt) };

  return (
    <AppShell.Page
      back={{ onClick: () => navigate(LIST) }}
      title={session.name}
      width={DOCUMENT_WIDTH}
      data-testid="count-sheet"
    >
      <PageHeader.Root>
        <PageHeader.Back href={LIST} onClick={(e) => { e.preventDefault(); navigate(LIST); }}>
          {t("v2.stock.cnt.back")}
        </PageHeader.Back>
        <PageHeader.Title>
          <HStack as="span" gap="3" wrap="wrap">
            <span>{title}</span>
            <StatusBadge status={statusBadge(session.status)} size="sm" label={t(`v2.stock.st.statuses.${session.status}`)} />
          </HStack>
        </PageHeader.Title>
        <PageHeader.Description>
          {by ? t("v2.stock.cnt.startedBy", { ...vars, by: by.name || by.email }) : t("v2.stock.cnt.startedAt", vars)}
        </PageHeader.Description>
        {!readOnly && (
          <PageHeader.Actions hideBelow="md">
            <Button size="sm" variant="outline" onClick={addLots} data-testid="count-add-lots">
              <PackagePlusIcon />
              {t("v2.stock.cnt.add")}
            </Button>
            <Menu.Root positioning={{ placement: "bottom-end" }}>
              <Menu.Trigger asChild>
                <IconButton variant="outline" size="sm" aria-label={t("v2.stock.more")}>
                  <icons.more />
                </IconButton>
              </Menu.Trigger>
              <Portal>
                <Menu.Positioner>
                  <Menu.Content>
                    <Menu.Item value="addAll" onSelect={addAllLots}>
                      <ListPlusIcon />
                      {t("v2.stock.cnt.addAll")}
                    </Menu.Item>
                    <Menu.Item value="void" color="fg.error" onSelect={cancelCount}>
                      <XCircleIcon />
                      {t("v2.stock.cnt.void")}
                    </Menu.Item>
                  </Menu.Content>
                </Menu.Positioner>
              </Portal>
            </Menu.Root>
          </PageHeader.Actions>
        )}
      </PageHeader.Root>
      {!readOnly && (
        <AppShell.PageActions
          phoneOnly
          main={{ value: "finish", label: t("v2.stock.cnt.finishShort"), icon: <CheckIcon />, onSelect: finish }}
          others={[{ value: "pause", label: t("v2.stock.cnt.pause"), onSelect: pause }]}
          more={[
            { value: "add", label: t("v2.stock.cnt.add"), onSelect: addLots },
            { value: "addAll", label: t("v2.stock.cnt.addAll"), onSelect: addAllLots },
            { value: "void", label: t("v2.stock.cnt.void"), destructive: true, onSelect: cancelCount },
          ]}
        />
      )}
      {readOnly && (
        <Alert.Root status="info" size="sm" mb="4">
          <Alert.Indicator />
          <Alert.Title>{t("v2.stock.cnt.readOnly", { status: t(`v2.stock.st.statuses.${session.status}`).toLowerCase() })}</Alert.Title>
        </Alert.Root>
      )}
      <Box bg={phone ? undefined : "bg"} rounded="xl" borderWidth={phone ? undefined : "1px"} p={phone ? "0" : "4"} mb="4">
        <CountProgress p={progress} />
        {!readOnly && <ScanBox lines={view} onFound={found} onMissing={(code) => setAdding({ query: code })} />}
      </Box>
      {phone && !readOnly ? (
        <PhoneCount current={current} recent={recent} edit={edit} />
      ) : (
        <CountTable
          name={session.name}
          lines={view}
          progress={progress}
          quick={quick}
          onQuick={(q) => {
            setQuick(q);
            setPage(1);
          }}
          scanned={scanned}
          touched={touched}
          edit={edit}
          actions={actions}
          readOnly={readOnly}
          page={page}
          onPage={setPage}
          onPause={pause}
          onFinish={finish}
        />
      )}
      <DispositionDialog sessionId={session.id} line={disposing} onClose={() => setDisposing(null)} />
      {!readOnly && (
        <AddLotsDialog
          session={session}
          lines={view}
          open={adding !== null}
          initialQuery={adding?.query ?? ""}
          onClose={() => setAdding(null)}
          onAdded={setPending}
        />
      )}
      <FinishDialog
        open={finishing}
        session={session}
        lines={view}
        onClose={() => setFinishing(false)}
        onFinish={async () => {
          const res = await complete.mutateAsync(session.id);
          notify(t("v2.stock.fin.done", { name: session.name }), "success", t("v2.stock.fin.doneHint", { n: num(res.movementsWritten, lang) }));
          setFinishing(false);
          navigate(LIST);
        }}
      />
    </AppShell.Page>
  );
}
