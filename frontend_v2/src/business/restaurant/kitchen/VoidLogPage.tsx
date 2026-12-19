import { Badge, Box, Flex, Stack, Text } from "@chakra-ui/react";
import { AppShell, EmptyState, QuickFilter } from "@wargasipil/san-ui-kit";
import { BanIcon } from "lucide-react";
import { useMemo, useState } from "react";
import { useTranslation } from "react-i18next";

import { ServerPager } from "../../../core/routes/cashBank/parts/ServerPager";
import { money } from "../../../core/routes/pos/words";
import { useLang } from "../../../core/routes/suppliers/format";
import { MK, periodFrom, queueLabel, type VoidPeriod } from "./model";
import { useVoidCount, useVoidLog } from "./queries";

const V = `${MK}voids.`;
const PAGE = 25;

// VoidLogPage is "Batal setelah ke dapur" (card R8, mockup resto_orders_1):
// every dish taken off after the kitchen had it, newest first, for EVERY role
// (San's decision: nobody's cancellation is hidden). Today / 7 days / 30
// days; each card says how many of what, when, which table or order, who and
// why, and whether the kitchen had already cooked it; the foot sums the
// period's value and who cancelled most.
export default function VoidLogPage() {
  const { t } = useTranslation();
  const lang = useLang();
  const [period, setPeriod] = useState<VoidPeriod>("today");
  const [page, setPage] = useState(0);
  const from = useMemo(() => ({ today: periodFrom("today", new Date()), "7d": periodFrom("7d", new Date()), "30d": periodFrom("30d", new Date()) }), []);
  const counts = { today: useVoidCount(from.today).data, "7d": useVoidCount(from["7d"]).data, "30d": useVoidCount(from["30d"]).data };
  const q = useVoidLog(from[period], page, PAGE);
  const rows = q.data?.tickets ?? [];
  const items = (["today", "7d", "30d"] as const).map((p) => ({ value: p, label: t(`${V}period.${p}`), count: counts[p] }));

  return (
    <AppShell.Page width="detail" title={t(`${V}title`)}>
      <Stack gap="4" data-testid="void-log">
        <Text color="ink.muted" textStyle="sm">
          {t(`${V}text`)}
        </Text>
        <QuickFilter
          label={t(`${V}periodLabel`)}
          items={items}
          value={period}
          onValueChange={({ value }) => {
            setPeriod(value as VoidPeriod);
            setPage(0);
          }}
        />
        {rows.length === 0 && !q.isPending ? (
          <EmptyState.Root size="md" data-testid="void-empty">
            <EmptyState.Indicator>
              <BanIcon />
            </EmptyState.Indicator>
            <EmptyState.Title>{t(`${V}empty`)}</EmptyState.Title>
            <EmptyState.Description>{t(`${V}emptyHint`)}</EmptyState.Description>
          </EmptyState.Root>
        ) : (
          <Stack gap="2">
            {rows.map((tk) =>
              tk.lines.map((l) => {
                const at = new Date(Number(tk.createdAt) * 1000);
                const time = at.toLocaleTimeString(lang === "en" ? "en-GB" : "id-ID", { hour: "2-digit", minute: "2-digit" });
                const day = period === "today" ? "" : `${at.toLocaleDateString(lang === "en" ? "en-GB" : "id-ID", { day: "numeric", month: "short" })} `;
                const where = tk.tableName ? t(`${MK}table`, { name: tk.tableName }) : queueLabel(tk.queueNo);
                return (
                  <Box key={l.id} bg="surface" borderWidth="1px" borderColor="border" rounded="xl" p="3" data-testid="void-row">
                    <Flex justify="space-between" gap="2" align="start">
                      <Text fontWeight="bold">
                        {l.qty}× {l.productName}
                      </Text>
                      <Badge size="sm" colorPalette={l.cooked ? "red" : "orange"} variant="subtle" flexShrink={0} data-testid="void-cooked">
                        {l.cooked ? t(`${V}cooked`) : t(`${V}notCooked`)}
                      </Badge>
                    </Flex>
                    <Text textStyle="xs" color="ink.muted">
                      {[`${day}${time}`, where, tk.stationName, tk.actorName && t(`${MK}by`, { name: tk.actorName })].filter(Boolean).join(" · ")}
                    </Text>
                    <Text textStyle="xs" color="ink.muted">
                      {t(`${MK}reason`, { reason: tk.reason || "—" })}
                      {l.amount > 0n ? ` · ${money(l.amount, lang)}` : ""}
                    </Text>
                  </Box>
                );
              }),
            )}
          </Stack>
        )}
        {(q.data?.total ?? 0) > 0 && (
          <Box bg="surface" borderWidth="1px" borderColor="border" rounded="xl" p="3" data-testid="void-summary">
            <Flex justify="space-between" py="1">
              <Text textStyle="sm" color="ink.muted">
                {t(`${V}value.${period}`)}
              </Text>
              <Text fontWeight="bold" fontVariantNumeric="tabular-nums" data-testid="void-total">
                {money(q.data?.totalAmount ?? 0n, lang)}
              </Text>
            </Flex>
            <Flex justify="space-between" py="1" borderTopWidth="1px" borderColor="border" gap="3">
              <Text textStyle="sm" color="ink.muted">
                {t(`${V}byWho`)}
              </Text>
              <Text fontWeight="semibold" textStyle="sm" textAlign="end">
                {(q.data?.byActor ?? []).map((a) => `${a.name || "—"} (${a.count})`).join(" · ")}
              </Text>
            </Flex>
          </Box>
        )}
        <ServerPager page={page + 1} pageSize={PAGE} total={q.data?.total ?? 0} onPageChange={(p) => setPage(p - 1)} />
      </Stack>
    </AppShell.Page>
  );
}
