import { Alert, Box, Flex, HStack, Progress, Stack, Text } from "@chakra-ui/react";
import { AppShell, type DetailAction, DetailPage, FactList, formatMoney, icons, SanSkeleton } from "@wargasipil/san-ui-kit";
import { FileTextIcon, ShoppingCartIcon, XCircleIcon } from "lucide-react";
import type { MouseEvent } from "react";
import { useTranslation } from "react-i18next";
import { useNavigate, useParams } from "react-router";

import type { Prescription } from "@gen/prescription_iface/v1/prescription_pb";

import { QueryArea } from "../../../core/app/QueryArea";
import { useLang } from "../../../core/routes/suppliers/format";
import { canEditRx, givenOf, quickOfStatus } from "../../../core/lib/rx";
import { dayOf, K, RxStatus, statusText } from "./parts/rows";
import { useCustomerPhone, useProductUnits, useRx } from "./queries";
import { LIST, useRxActions } from "./useRxActions";
import { DOCUMENT_WIDTH } from "../../../core/app/pageWidth";

// RxDetailPage is one prescription (/prescriptions/:id) as a document (kit
// Detail pages rule 2): the medicines with what was given of each on the
// left, Pasien and Resep on the right. The solid main action on an active
// prescription is "Tebus di kasir"; Ubah beside it and Batalkan resep (red,
// asks first) in "..." for the roles that may write.
export default function RxDetailPage() {
  const { id = "" } = useParams();
  const navigate = useNavigate();
  const q = useRx(id);
  return (
    <AppShell.Page width={DOCUMENT_WIDTH} back={{ href: LIST, onClick: () => navigate(LIST) }}>
      <QueryArea
        query={q}
        skeleton={
          <Stack gap="4">
            <SanSkeleton shape="line" w="40%" h="8" />
            <SanSkeleton shape="block" h="48" />
          </Stack>
        }
      >
        {(r) => <RxView r={r} />}
      </QueryArea>
    </AppShell.Page>
  );
}

function RxView({ r }: { r: Prescription }) {
  const { t } = useTranslation();
  const lang = useLang();
  const navigate = useNavigate();
  const actions = useRxActions();
  const products = useProductUnits(r.items.map((i) => i.productId)).map;
  const customer = useCustomerPhone(r.customerId).data;
  const active = r.status === "ACTIVE";
  const g = givenOf(r.items);
  const editable = canEditRx(r);
  // Partly given: Ubah is not offered (the lines are a record now); the note
  // under the header says why and what to do instead.
  const lockedByGiven = active && actions.canWrite && editable.given;

  const main: DetailAction | undefined = active
    ? { value: "fill", label: t(`${K}fillAtCashier`), icon: <ShoppingCartIcon />, onSelect: () => actions.fill(r) }
    : undefined;
  const others: DetailAction[] =
    editable.ok && actions.canWrite ? [{ value: "edit", label: t(`${K}edit`), icon: <icons.edit />, onSelect: () => actions.edit(r) }] : [];
  const more: DetailAction[] =
    active && actions.canWrite
      ? [{ value: "cancel", label: t(`${K}cancel`), icon: <XCircleIcon />, destructive: true, onSelect: () => void actions.cancel(r) }]
      : [];

  const patient = [
    { id: "name", label: t(`${K}name`), value: r.customerName || "—" },
    { id: "phone", label: t(`${K}phone`), value: customer?.phone || "—" },
    { id: "age", label: t(`${K}age`), value: r.patientAge ? `${r.patientAge} ${t(`${K}ageUnit`)}` : "—" },
    { id: "weight", label: t(`${K}weight`), value: r.patientWeight || "—" },
    { id: "allergy", label: t(`${K}allergy`), value: r.patientAllergy || t(`${K}allergyNone`) },
  ];
  const info = [
    { id: "no", label: t(`${K}rxNo`), value: r.rxNo },
    { id: "doctor", label: t(`${K}doctor`), value: r.issuerName },
    { id: "issued", label: t(`${K}issued`), value: dayOf(r.issuedAt, lang) },
    { id: "until", label: t(`${K}validTo`), value: dayOf(r.expiresAt, lang) },
    ...(r.biayaJasa > 0n ? [{ id: "fee", label: t(`${K}fee`), value: formatMoney(Number(r.biayaJasa), lang) }] : []),
    ...(r.note ? [{ id: "note", label: t(`${K}note`), value: r.note }] : []),
  ];

  return (
    <DetailPage.Root tabs={[]}>
      <DetailPage.Header
        back={{
          label: t(`${K}back`),
          href: LIST,
          onClick: (e: MouseEvent<HTMLAnchorElement>) => {
            e.preventDefault();
            navigate(LIST);
          },
        }}
        media={<FileTextIcon />}
        title={r.rxNo}
        status={<RxStatus r={r} />}
        subtitle={t(`${K}subtitle`, { doctor: r.issuerName, issued: dayOf(r.issuedAt, lang), until: dayOf(r.expiresAt, lang) })}
        actions={{ main, others, more }}
      />
      {!active && (
        <Alert.Root status="info" size="sm" mb="4">
          <Alert.Indicator />
          <Alert.Title fontWeight="normal">{t(`${K}readOnly`, { status: statusText(t, r).toLowerCase() })}</Alert.Title>
        </Alert.Root>
      )}
      {lockedByGiven && (
        <Alert.Root status="info" size="sm" mb="4" data-testid="rx-edit-locked">
          <Alert.Indicator />
          <Alert.Title fontWeight="normal">{t(`${K}editLocked`)}</Alert.Title>
        </Alert.Root>
      )}
      {r.patientAllergy && active && (
        <Alert.Root status="error" size="sm" mb="4" data-testid="rx-allergy">
          <Alert.Indicator />
          <Alert.Title fontWeight="normal">
            {t(`${K}allergy`)}: {r.patientAllergy}
          </Alert.Title>
        </Alert.Root>
      )}
      <DetailPage.Document
        side={
          <>
            <DetailPage.Card title={t(`${K}patientCard`)} data-testid="card-patient">
              <FactList items={patient} />
            </DetailPage.Card>
            <DetailPage.Card title={t(`${K}info`)} data-testid="card-info">
              <FactList items={info} />
            </DetailPage.Card>
          </>
        }
      >
        <DetailPage.Card title={t(`${K}medicines`)} count={r.items.length} data-testid="card-lines">
          <Stack gap="0">
            {r.items.map((it) => {
              const p = products.get(it.productId);
              const done = it.dispensedQty >= it.prescribedQty;
              return (
                <Box key={it.id} py="3" borderBottomWidth="1px" borderColor="border" _last={{ borderBottomWidth: "0" }}>
                  <Flex justify="space-between" gap="3" align="baseline">
                    <Text fontWeight="semibold">{p?.name ?? "…"}</Text>
                    <Text textStyle="sm" color={done ? "green.fg" : "ink.muted"} whiteSpace="nowrap" fontVariantNumeric="tabular-nums">
                      {t(`${K}givenLine`, { given: it.dispensedQty, qty: it.prescribedQty, unit: p?.unit ?? "" })}
                    </Text>
                  </Flex>
                  <HStack gap="3" mt="1">
                    <Text textStyle="xs" color="ink.muted" flex="1">
                      {[p?.sku, it.dosageInstructions].filter(Boolean).join(" · ")}
                    </Text>
                    <Progress.Root value={(Math.min(it.dispensedQty, it.prescribedQty) / Math.max(1, it.prescribedQty)) * 100} size="xs" w="20" colorPalette={done ? "green" : "brand"}>
                      <Progress.Track>
                        <Progress.Range />
                      </Progress.Track>
                    </Progress.Root>
                  </HStack>
                </Box>
              );
            })}
          </Stack>
          <Text textStyle="xs" color="ink.muted" mt="3">
            {t(`${K}givenLabel`, { given: g.given, total: g.total })} · {t(`${K}status.${quickOfStatus(r.status)}`)}
          </Text>
        </DetailPage.Card>
      </DetailPage.Document>
    </DetailPage.Root>
  );
}
