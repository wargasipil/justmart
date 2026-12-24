import { Badge, Box, Flex, HStack, Stack, Text } from "@chakra-ui/react";
import { AppShell, type DetailAction, DetailPage, SanSkeleton } from "@wargasipil/san-ui-kit";
import { MessageCircleIcon, PrinterIcon, VaultIcon } from "lucide-react";
import type { MouseEvent } from "react";
import type { TFunction } from "i18next";
import { useTranslation } from "react-i18next";
import { useNavigate, useParams } from "react-router";

import { ShiftStatus, type Shift } from "@gen/pos_iface/v1/shift_pb";

import { QueryArea } from "../../app/QueryArea";
import { useAuth } from "../../lib/auth";
import { hasRole, MANAGERS } from "../../lib/roles";
import { useLang } from "../suppliers/format";
import { reportGroups, type ReportLine, waText } from "./model";
import { useShift } from "./queries";
import { clock, day, K, money, signed } from "./words";
import { DOCUMENT_WIDTH } from "../../app/pageWidth";

const LIST = "/shifts";

// ShiftReportPage is Laporan shift (/shifts/report/:id, mockup resto_shift_1
// phone): who and which drawer, then three blocks: the money in and out
// (modal awal, cash sales, QRIS / Kartu / non-cash, kas masuk / keluar with
// their notes, cash refunds), the cash check (expected, counted, Selisih in
// red when short) and what was sold. Cetak prints the page, Kirim WA sends it
// as text. A cashier reads their warehouse's shifts; managers any (the owner
// opens it from the bell).
export default function ShiftReportPage() {
  const { id = "" } = useParams();
  const navigate = useNavigate();
  const { user } = useAuth();
  const manager = hasRole(user?.role, MANAGERS);
  const back = manager ? LIST : "/pos";
  const q = useShift(id);
  return (
    <AppShell.Page width={DOCUMENT_WIDTH} back={{ href: back, onClick: () => navigate(back) }}>
      <QueryArea
        query={q}
        skeleton={
          <Stack gap="4">
            <SanSkeleton shape="line" w="40%" h="8" />
            <SanSkeleton shape="block" h="48" />
          </Stack>
        }
      >
        {(s) => <Report s={s} back={back} />}
      </QueryArea>
    </AppShell.Page>
  );
}

function lineLabel(t: TFunction, l: ReportLine): string {
  if (l.key === "cashOut" && l.note) return t(`${K}line.cashOutNote`, { note: l.note });
  if (l.key === "cashIn" && l.note) return t(`${K}line.cashInNote`, { note: l.note });
  if (l.key === "refunds") return t(`${K}line.refunds`, { n: l.n ?? 0 });
  return t(`${K}line.${l.key}`);
}

function Report({ s, back }: { s: Shift; back: string }) {
  const { t } = useTranslation();
  const lang = useLang();
  const navigate = useNavigate();
  const closed = s.status === ShiftStatus.CLOSED;
  const groups = reportGroups(s, closed);
  const value = (l: ReportLine) => (l.money ? (l.negative ? `−${money(l.amount, lang)}` : l.key === "difference" ? signed(l.amount, lang) : money(l.amount, lang)) : String(l.amount));
  const end = closed ? s.closedAt : BigInt(Math.floor(Date.now() / 1000));
  const sub = closed
    ? t(`${K}report.sub`, { date: day(s.openedAt, lang), from: clock(s.openedAt, lang), to: clock(end, lang), n: s.saleCount })
    : t(`${K}report.subOpen`, { date: day(s.openedAt, lang), from: clock(s.openedAt, lang), n: s.saleCount });
  const title = `${s.openedByName} · ${s.drawerName}`;
  const sendWa = () => {
    const text = waText(t(`${K}report.title`), `${title} · ${sub}`, groups, (l) => lineLabel(t, l), value);
    window.open(`https://wa.me/?text=${encodeURIComponent(text)}`, "_blank", "noopener");
  };
  const print: DetailAction = { value: "print", label: t(`${K}report.print`), icon: <PrinterIcon />, onSelect: () => window.print() };
  const wa: DetailAction = { value: "wa", label: t(`${K}report.wa`), icon: <MessageCircleIcon />, onSelect: sendWa };

  return (
    <DetailPage.Root tabs={[]}>
      <DetailPage.Header
        back={{
          label: back === LIST ? t(`${K}report.back`) : t("v2.pos.title"),
          href: back,
          onClick: (e: MouseEvent<HTMLAnchorElement>) => {
            e.preventDefault();
            navigate(back);
          },
        }}
        media={<VaultIcon />}
        title={t(`${K}report.title`)}
        status={
          <Badge colorPalette={closed ? "green" : "blue"} data-testid="shift-status">
            {closed ? t(`${K}report.closed`) : t(`${K}report.open`)}
          </Badge>
        }
        subtitle={s.warehouseName}
        actions={{ main: print, others: [wa], more: [] }}
      />
      <Stack gap="3" maxW="xl" data-testid="shift-report">
        <Box bg="surface" borderWidth="1px" borderColor="border" rounded="lg" px="4" py="3">
          <Flex justify="space-between" align="start" gap="3">
            <Box minW="0">
              <Text fontWeight="bold" data-testid="shift-report-title">
                {title}
              </Text>
              <Text textStyle="xs" color="ink.muted">
                {sub}
              </Text>
            </Box>
          </Flex>
          {closed && s.closedByName && s.closedByName !== s.openedByName && (
            <Text textStyle="xs" color="ink.muted" mt="1">
              {t(`${K}report.closedBy`, { who: s.closedByName })}
            </Text>
          )}
          {s.closeNote && (
            <Text textStyle="xs" color="ink.muted" mt="1">
              {t(`${K}report.note`, { note: s.closeNote })}
            </Text>
          )}
        </Box>
        {groups.map((g, i) => (
          <Box key={i} bg="surface" borderWidth="1px" borderColor="border" rounded="lg" px="4" py="1" data-testid={`shift-block-${i}`}>
            {g.map((l) => {
              const diff = l.key === "difference";
              const short = diff && l.amount < 0;
              return (
                <Flex
                  key={l.key}
                  justify="space-between"
                  gap="3"
                  py="2.5"
                  borderBottomWidth="1px"
                  borderColor="border"
                  _last={{ borderBottomWidth: "0" }}
                  textStyle="sm"
                  data-testid={`shift-line-${l.key}`}
                >
                  <Text color={diff ? "ink" : "ink.muted"} fontWeight={diff ? "bold" : undefined}>
                    {lineLabel(t, l)}
                  </Text>
                  <Text fontWeight="semibold" fontVariantNumeric="tabular-nums" color={short ? "red.fg" : diff && l.amount > 0 ? "orange.fg" : undefined}>
                    {value(l)}
                  </Text>
                </Flex>
              );
            })}
          </Box>
        ))}
        {s.count.length > 0 && (
          <Box bg="surface" borderWidth="1px" borderColor="border" rounded="lg" px="4" py="3" data-testid="shift-count-list">
            <Text textStyle="sm" fontWeight="semibold" mb="1">
              {t(`${K}report.count`)}
            </Text>
            {s.count.map((c) => (
              <HStack key={String(c.denomination)} justify="space-between" textStyle="xs" color="ink.muted">
                <Text>
                  {Number(c.denomination).toLocaleString(lang === "en" ? "en-GB" : "id-ID")} × {c.count}
                </Text>
                <Text fontVariantNumeric="tabular-nums">{money(c.denomination * BigInt(c.count), lang)}</Text>
              </HStack>
            ))}
            {s.coins > 0n && (
              <HStack justify="space-between" textStyle="xs" color="ink.muted">
                <Text>{t(`${K}close.coins`)}</Text>
                <Text fontVariantNumeric="tabular-nums">{money(s.coins, lang)}</Text>
              </HStack>
            )}
          </Box>
        )}
      </Stack>
    </DetailPage.Root>
  );
}
