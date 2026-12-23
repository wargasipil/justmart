import { Box, Button, chakra, Dialog, Flex, IconButton, Menu, Portal, Stack, Text } from "@chakra-ui/react";
import { notify } from "../../../core/lib/notify";
import { ChefHatIcon, EllipsisVerticalIcon, HistoryIcon, LogOutIcon, PrinterIcon, Undo2Icon, XIcon } from "lucide-react";
import { useEffect, useMemo, useState } from "react";
import { useTranslation } from "react-i18next";
import { useNavigate } from "react-router";

import { type KitchenTicket, TicketKind, TicketPrintState } from "@gen/pos_iface/v1/kitchen_pb";
import { Role } from "@gen/auth_iface/v1/policy_pb";

import { useAuth } from "../../../core/lib/auth";
import { serverFieldError } from "../../../core/lib/formErrors";
import { type Age, ageOf, ageText, MK, sortForScreen, ticketTitle } from "./model";
import { useFinish, useKitchenSetup, useReopen, useReprint, useStrike, useTickets } from "./queries";

// The board's own colours: a dark frame that reads in a hot kitchen, white
// cards, the header by age (indigo new, amber, red) - mockup R-D7b. Fixed
// values, never the app's light/dark tokens: the screen looks the same on a
// kitchen tablet whatever the device's theme.
const BOARD = { bg: "#1c1c1f", chip: "#2c2c31", text: "#f4f4f5", muted: "#a1a1aa" };
const HEAD: Record<Age | "void", string> = { new: "#4f46e5", warn: "#d97706", late: "#dc2626", void: "#18181b" };

function useNowSec(every = 15_000) {
  const [now, setNow] = useState(() => Math.floor(Date.now() / 1000));
  useEffect(() => {
    const id = window.setInterval(() => setNow(Math.floor(Date.now() / 1000)), every);
    return () => window.clearInterval(id);
  }, [every]);
  return now;
}

// KitchenScreen is the kitchen screen (KDS, card R8, mockup resto_kitchen_1
// R-D7b): a work mode for the Dapur role (and the staff), dark, for a tablet
// or a TV in landscape. One card per ticket, the oldest left; the header's
// colour says how long it has waited; tap a dish to strike it; ONE step
// "Selesai" (the order is Siap for the waiter when its last ticket is done).
// A BATAL ticket comes first, closed with "Oke". Station chips filter Dapur /
// Bar; "Selesai tadi" brings back a ticket finished by mistake.
export default function KitchenScreen() {
  const { t } = useTranslation();
  const navigate = useNavigate();
  const { user, logout } = useAuth();
  const [station, setStation] = useState("");
  const [recentOpen, setRecentOpen] = useState(false);
  const now = useNowSec();
  const setup = useKitchenSetup();
  const tickets = useTickets(station);
  const stations = (setup.data?.stations ?? []).filter((s) => s.showOnScreen);
  const warn = setup.data?.settings?.warnMinutes ?? 5;
  const late = setup.data?.settings?.lateMinutes ?? 15;
  const all = tickets.data;
  const cards = useMemo(() => sortForScreen(all?.tickets ?? []), [all]);
  const openBy = all?.openByStation ?? {};
  const totalOpen = Object.values(openBy).reduce((a, b) => a + b, 0);
  const kitchenOnly = user?.role === Role.KITCHEN;

  return (
    <Box minH="100dvh" h={{ md: "100dvh" }} bg={BOARD.bg} color={BOARD.text} display="flex" flexDirection="column" data-testid="kds">
      <Flex as="header" align="center" gap="2" px={{ base: "3", md: "5" }} py="3" wrap="wrap">
        <ChefHatIcon size={22} />
        <Text fontWeight="bold" textStyle="xl" me="2">
          {t(`${MK}title`)}
        </Text>
        <Flex gap="2" wrap="wrap" data-testid="kds-stations">
          {stations.map((s) => (
            <StationChip key={s.id} label={s.name} n={openBy[s.id] ?? 0} active={station === s.id} onClick={() => setStation(s.id)} />
          ))}
          <StationChip label={t(`${MK}all`)} n={stations.length > 0 ? undefined : totalOpen} active={station === ""} onClick={() => setStation("")} />
        </Flex>
        <Flex ms="auto" align="center" gap="2">
          <Text textStyle="sm" color={BOARD.muted} display={{ base: "none", md: "block" }} data-testid="kds-stats">
            {t(`${MK}stats`, { avg: all?.avgMinutesToday ?? 0, n: all?.ticketsToday ?? 0 })}
          </Text>
          <Button size="sm" variant="outline" color={BOARD.text} borderColor="#3f3f46" bg={BOARD.chip} _hover={{ bg: "#3f3f46" }} onClick={() => setRecentOpen(true)} data-testid="kds-recent">
            <HistoryIcon />
            {t(`${MK}recent`)}
          </Button>
          <Menu.Root positioning={{ placement: "bottom-end" }}>
            <Menu.Trigger asChild>
              <IconButton size="sm" variant="ghost" color={BOARD.text} _hover={{ bg: "#3f3f46" }} aria-label={t(`${MK}more`)} data-testid="kds-more">
                <EllipsisVerticalIcon />
              </IconButton>
            </Menu.Trigger>
            <Portal>
              <Menu.Positioner>
                <Menu.Content>
                  <Menu.Item value="voids" onClick={() => navigate("/voids")}>
                    {t(`${MK}voidLog`)}
                  </Menu.Item>
                  {!kitchenOnly && (
                    <Menu.Item value="back" onClick={() => navigate("/")}>
                      {t(`${MK}back`)}
                    </Menu.Item>
                  )}
                  <Menu.Item value="logout" onClick={() => void logout().then(() => navigate("/login"))}>
                    <LogOutIcon />
                    {t(`${MK}logout`)}
                  </Menu.Item>
                </Menu.Content>
              </Menu.Positioner>
            </Portal>
          </Menu.Root>
        </Flex>
      </Flex>
      {cards.length === 0 ? (
        <Flex flex="1" align="center" justify="center" direction="column" gap="2" color={BOARD.muted} p="8" data-testid="kds-empty">
          <ChefHatIcon size={40} />
          <Text textStyle="lg">{tickets.isPending ? t(`${MK}loading`) : t(`${MK}empty`)}</Text>
        </Flex>
      ) : (
        <Flex
          flex="1"
          minH="0"
          gap="3"
          px={{ base: "3", md: "5" }}
          pb="4"
          direction={{ base: "column", md: "row" }}
          overflowX={{ md: "auto" }}
          align={{ md: "stretch" }}
          data-testid="kds-cards"
        >
          {cards.map((tk) => (
            <TicketCard key={tk.id} ticket={tk} age={tk.kind === TicketKind.VOID ? "void" : ageOf(tk.createdAt, now, warn, late)} nowSec={now} />
          ))}
        </Flex>
      )}
      <RecentDialog open={recentOpen} station={station} onClose={() => setRecentOpen(false)} nowSec={now} />
    </Box>
  );
}

function StationChip({ label, n, active, onClick }: { label: string; n?: number; active: boolean; onClick(): void }) {
  return (
    <chakra.button
      type="button"
      px="3"
      py="1"
      rounded="full"
      fontWeight="semibold"
      textStyle="sm"
      bg={active ? "#4f46e5" : BOARD.chip}
      color="white"
      onClick={onClick}
      aria-pressed={active}
      data-testid={`kds-station-${label}`}
    >
      {label}
      {n !== undefined && n > 0 ? ` ${n}` : ""}
    </chakra.button>
  );
}

// TicketCard: one ticket. Tap a dish to strike it; Selesai (or Oke on a
// BATAL) is the one step.
function TicketCard({ ticket: tk, age, nowSec }: { ticket: KitchenTicket; age: Age | "void"; nowSec: number }) {
  const { t } = useTranslation();
  const finish = useFinish();
  const strike = useStrike();
  const reprint = useReprint();
  const isVoid = tk.kind === TicketKind.VOID;
  const fail = (err: unknown) => notify.failed({ title: t(`${MK}failed`), description: serverFieldError(err).message, error: err });
  const done = async () => {
    try {
      await finish.mutateAsync(tk.id);
    } catch (err) {
      fail(err);
    }
  };
  return (
    <Flex
      direction="column"
      bg="white"
      color="#18181b"
      rounded="xl"
      overflow="hidden"
      w={{ base: "full", md: "19rem" }}
      flexShrink={0}
      minH={{ base: "auto", md: "0" }}
      borderWidth={isVoid ? "3px" : "0"}
      borderColor="#dc2626"
      data-testid={`kds-card-${tk.tableName ? `meja-${tk.tableName}` : tk.queueNo}`}
      data-age={age}
      data-kind={isVoid ? "void" : "order"}
    >
      <Flex bg={HEAD[age]} color="white" px="3" py="2" align="center" gap="2">
        <Text fontWeight="bold" textStyle="sm" truncate>
          {isVoid ? `${t(`${MK}batal`)} · ` : ""}
          {ticketTitle(tk, t as never)}
        </Text>
        <Text ms="auto" textStyle="xs" flexShrink={0} data-testid="kds-age">
          {ageText(tk.createdAt, nowSec, t as never)}
        </Text>
      </Flex>
      {isVoid && (
        <Text px="3" pt="2" textStyle="xs" color="#b91c1c" fontWeight="semibold">
          {[tk.actorName && t(`${MK}by`, { name: tk.actorName }), tk.reason && t(`${MK}reason`, { reason: tk.reason })].filter(Boolean).join(" · ")}
        </Text>
      )}
      <Stack gap="0" px="3" py="1" flex="1" overflowY={{ md: "auto" }}>
        {tk.lines.map((l) => (
          <chakra.button
            key={l.id}
            type="button"
            textAlign="start"
            display="flex"
            gap="3"
            py="2.5"
            borderBottomWidth="1px"
            borderColor="#e4e4e7"
            opacity={l.struck ? 0.45 : 1}
            textDecoration={l.struck || isVoid ? "line-through" : undefined}
            disabled={isVoid}
            onClick={() => strike.mutate({ lineId: l.id, struck: !l.struck })}
            aria-pressed={l.struck}
            data-testid={`kds-line-${l.productName}`}
            data-struck={l.struck ? "true" : "false"}
          >
            <Text fontWeight="bold" textStyle="md" minW="7">
              {l.qty}×
            </Text>
            <Box minW="0">
              <Text fontWeight="bold" textStyle="md">
                {l.productName}
              </Text>
              {l.options.map((o) => (
                <Text key={o} textStyle="xs" color="#52525b">
                  {o}
                </Text>
              ))}
              {l.note && (
                <Text textStyle="xs" color="#c2410c" fontWeight="bold">
                  {l.note}
                </Text>
              )}
            </Box>
          </chakra.button>
        ))}
      </Stack>
      {tk.printState === TicketPrintState.FAILED && (
        <Flex px="3" pt="2" align="center" gap="2" textStyle="xs" color="#b91c1c">
          <PrinterIcon size={14} />
          <Text flex="1">{t(`${MK}printFailed`)}</Text>
          <Button
            size="2xs"
            variant="outline"
            loading={reprint.isPending}
            onClick={() => reprint.mutateAsync(tk.id).then(() => notify(t(`${MK}reprinted`), "success"), fail)}
            data-testid="kds-reprint"
          >
            {t(`${MK}reprint`)}
          </Button>
        </Flex>
      )}
      <Box p="3">
        <Button
          w="full"
          size="lg"
          bg={isVoid ? "#dc2626" : "#16a34a"}
          color="white"
          _hover={{ bg: isVoid ? "#b91c1c" : "#15803d" }}
          loading={finish.isPending}
          onClick={() => void done()}
          data-testid="kds-done"
        >
          {isVoid ? t(`${MK}ok`) : t(`${MK}done`)}
        </Button>
      </Box>
    </Flex>
  );
}

// RecentDialog: "Selesai tadi", the last finished tickets, each with
// Kembalikan (back on the screen) and Cetak ulang.
function RecentDialog({ open, station, onClose, nowSec }: { open: boolean; station: string; onClose(): void; nowSec: number }) {
  const { t } = useTranslation();
  const q = useTickets(station, true);
  const reopen = useReopen();
  const reprint = useReprint();
  const fail = (err: unknown) => notify.failed({ title: t(`${MK}failed`), description: serverFieldError(err).message, error: err });
  return (
    <Dialog.Root open={open} onOpenChange={({ open: o }) => !o && onClose()} size={{ base: "full", md: "md" }}>
      <Portal>
        <Dialog.Backdrop />
        <Dialog.Positioner>
          <Dialog.Content data-testid="kds-recent-dialog">
            <Dialog.Header>
              <Dialog.Title>{t(`${MK}recentTitle`)}</Dialog.Title>
              <Dialog.CloseTrigger asChild>
                <IconButton size="sm" variant="ghost" aria-label={t("common.close")}>
                  <XIcon />
                </IconButton>
              </Dialog.CloseTrigger>
            </Dialog.Header>
            <Dialog.Body>
              {open && (q.data?.tickets ?? []).length === 0 && (
                <Text color="ink.muted" textStyle="sm">
                  {t(`${MK}recentEmpty`)}
                </Text>
              )}
              <Stack gap="0">
                {open &&
                  (q.data?.tickets ?? []).map((tk) => (
                    <Flex key={tk.id} align="center" gap="3" py="2.5" borderBottomWidth="1px" borderColor="border" data-testid="kds-recent-row">
                      <Box flex="1" minW="0">
                        <Text fontWeight="semibold" textStyle="sm" truncate>
                          {tk.kind === TicketKind.VOID ? `${t(`${MK}batal`)} · ` : ""}
                          {ticketTitle(tk, t as never)} · {tk.stationName}
                        </Text>
                        <Text textStyle="xs" color="ink.muted" truncate>
                          {tk.lines.map((l) => `${l.qty}× ${l.productName}`).join(", ")}
                        </Text>
                        <Text textStyle="xs" color="ink.muted">
                          {t(`${MK}doneAgo`, { when: ageText(tk.doneAt, nowSec, t as never), who: tk.doneByName || "—" })}
                        </Text>
                      </Box>
                      {tk.printState !== TicketPrintState.NONE && (
                        <IconButton size="xs" variant="ghost" aria-label={t(`${MK}reprint`)} onClick={() => reprint.mutateAsync(tk.id).then(() => notify(t(`${MK}reprinted`), "success"), fail)}>
                          <PrinterIcon />
                        </IconButton>
                      )}
                      {tk.onScreen && (
                        <Button size="xs" variant="outline" onClick={() => reopen.mutateAsync(tk.id).then(undefined, fail)} data-testid="kds-reopen">
                          <Undo2Icon />
                          {t(`${MK}reopen`)}
                        </Button>
                      )}
                    </Flex>
                  ))}
              </Stack>
            </Dialog.Body>
          </Dialog.Content>
        </Dialog.Positioner>
      </Portal>
    </Dialog.Root>
  );
}
