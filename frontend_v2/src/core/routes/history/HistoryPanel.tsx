import { Avatar, Box, chakra, Circle, Flex, Stack, Table, Text } from "@chakra-ui/react";
import { BotIcon } from "lucide-react";
import { useState } from "react";
import { useTranslation } from "react-i18next";

import type { DocumentEvent } from "@gen/history_iface/v1/history_pb";

import { ServerPager } from "../cashBank/parts/ServerPager";
import { moment } from "../orders/words";
import { useLang } from "../suppliers/format";
import { actorText, eventView, K, type Tone } from "./model";
import { type DocKind, HISTORY_PAGE, useHistory } from "./queries";

// HistoryPanel is a document's Riwayat (card HS1, mockups hist_2 / hist_3):
// on desktop a table Waktu | dot | Kegiatan (bold, a detail line, a draft
// edit's grey "what changed" box) | Oleh (initial, name · role; "Sistem ·
// otomatis" with a bot); on a phone one block per event: title, detail,
// "name · role · time". Newest first, paged on the server. A document from
// before v2.1.0 has none: the empty note says history starts at the update.

const dot: Record<Tone, string> = {
  blue: "blue.solid",
  amber: "orange.solid",
  green: "green.solid",
  red: "red.solid",
  grey: "gray.400",
};

export function HistoryPanel({ kind, id }: { kind: DocKind; id: string }) {
  const { t } = useTranslation();
  const lang = useLang();
  const [page, setPage] = useState(0);
  const q = useHistory(kind, id, page);
  const events = q.data?.events ?? [];
  const total = q.data?.total ?? 0;

  if (q.isSuccess && total === 0) {
    return (
      <Text textStyle="sm" color="ink.muted" py="4" data-testid="history-empty">
        {t(`${K}empty`)}
      </Text>
    );
  }
  return (
    <Box data-testid="history">
      <Table.Root size="sm" hideBelow="md" data-testid="history-table">
        <Table.Header>
          <Table.Row>
            <Table.ColumnHeader w="24">{t(`${K}col.when`)}</Table.ColumnHeader>
            <Table.ColumnHeader w="6" />
            <Table.ColumnHeader>{t(`${K}col.what`)}</Table.ColumnHeader>
            <Table.ColumnHeader w="56">{t(`${K}col.who`)}</Table.ColumnHeader>
          </Table.Row>
        </Table.Header>
        <Table.Body>
          {events.map((ev) => (
            <EventRow key={ev.id} ev={ev} lang={lang} />
          ))}
        </Table.Body>
      </Table.Root>
      <Stack hideFrom="md" gap="0" data-testid="history-list">
        {events.map((ev) => (
          <EventItem key={ev.id} ev={ev} lang={lang} />
        ))}
      </Stack>
      {total > HISTORY_PAGE && <ServerPager page={page + 1} pageSize={HISTORY_PAGE} total={total} onPageChange={(p) => setPage(p - 1)} />}
    </Box>
  );
}

function EventRow({ ev, lang }: { ev: DocumentEvent; lang: "id" | "en" }) {
  const { t } = useTranslation();
  const v = eventView(t, lang, ev);
  const m = moment(ev.atUnix, lang);
  const who = actorText(t, ev);
  return (
    <Table.Row data-testid="history-row" data-action={ev.action}>
      <Table.Cell verticalAlign="top">
        <Text fontWeight="semibold">{m.dayMonth}</Text>
        <Text textStyle="xs" color="ink.muted">
          {m.time}
        </Text>
      </Table.Cell>
      <Table.Cell verticalAlign="top" pt="3">
        <Circle size="2" bg={dot[v.tone]} data-tone={v.tone} />
      </Table.Cell>
      <Table.Cell verticalAlign="top">
        <Text fontWeight="semibold" data-testid="history-title">
          {v.title}
        </Text>
        {v.detail && (
          <Text textStyle="xs" color="ink.muted">
            {v.detail}
          </Text>
        )}
        {v.diff && <DiffBox text={v.diff} />}
      </Table.Cell>
      <Table.Cell verticalAlign="top" data-testid="history-who">
        <Flex align="center" gap="2">
          <Initial system={ev.system} name={who.name} />
          <Text textStyle="sm">
            {who.name}
            {who.role && (
              <chakra.span color="ink.muted" textStyle="xs">
                {" · "}
                {who.role}
              </chakra.span>
            )}
          </Text>
        </Flex>
      </Table.Cell>
    </Table.Row>
  );
}

function EventItem({ ev, lang }: { ev: DocumentEvent; lang: "id" | "en" }) {
  const { t } = useTranslation();
  const v = eventView(t, lang, ev);
  const m = moment(ev.atUnix, lang);
  const who = actorText(t, ev);
  return (
    <Flex gap="3" py="3" borderBottomWidth="1px" borderColor="border" _last={{ borderBottomWidth: "0" }} data-testid="history-item">
      <Circle size="2" mt="2" flexShrink={0} bg={dot[v.tone]} />
      <Box minW="0">
        <Text fontWeight="semibold">{v.title}</Text>
        {v.detail && (
          <Text textStyle="xs" color="ink.muted">
            {v.detail}
          </Text>
        )}
        {v.diff && <DiffBox text={v.diff} />}
        <Text textStyle="xs" color="ink.muted" mt="1">
          {[who.name, who.role, `${m.dayMonth} ${m.time}`].filter(Boolean).join(" · ")}
        </Text>
      </Box>
    </Flex>
  );
}

function DiffBox({ text }: { text: string }) {
  return (
    <Box mt="1.5" px="2.5" py="1.5" bg="bg.muted" rounded="md" textStyle="xs" data-testid="history-diff">
      {text}
    </Box>
  );
}

function Initial({ system, name }: { system: boolean; name: string }) {
  if (system) {
    return (
      <Circle size="6" bg="bg.muted" color="ink.muted" flexShrink={0}>
        <BotIcon size={14} />
      </Circle>
    );
  }
  return (
    <Avatar.Root size="2xs" colorPalette="blue" variant="subtle" flexShrink={0}>
      <Avatar.Fallback>{(name.trim()[0] ?? "?").toUpperCase()}</Avatar.Fallback>
    </Avatar.Root>
  );
}
