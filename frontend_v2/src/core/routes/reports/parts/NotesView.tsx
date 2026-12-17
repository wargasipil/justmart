import { Box, Button, Heading, Stack, Text } from "@chakra-ui/react";
import { icons, Statement } from "@wargasipil/san-ui-kit";
import { useTranslation } from "react-i18next";

import type { CalkNote } from "../models/calk";
import { noteAnchor } from "../models/notes";

export interface NotesViewProps {
  notes: readonly CalkNote[];
  company: string;
  heading: string;
  period: string;
  // footer: the small muted lines under the notes (the SAK EMKM line).
  footer: readonly string[];
  // onEditGeneral (the owner, on screen) opens the note 1 editor.
  onEditGeneral?(): void;
}

// NotesView is the Catatan atas Laporan Keuangan as on screen and on paper:
// the centred heading, then each note (its anchor "note-<n>", the number and
// title, its text, and its breakdown as statement lines with the total that
// matches the statement line it explains).
export function NotesView({ notes, company, heading, period, footer, onEditGeneral }: NotesViewProps) {
  const { t } = useTranslation();
  return (
    <Stack gap="6">
      <Statement.Root columns={[]}>
        <Statement.Heading company={company} title={heading} period={period} />
      </Statement.Root>
      {notes.map((n) => (
        <Box as="section" key={n.n} id={noteAnchor(n.n)} scrollMarginTop="20" css={{ breakInside: "avoid-page" }}>
          <Heading as="h3" textStyle="md" fontWeight="semibold" mb="2">
            {t("v2.reports.calk.noteTitle", { n: n.n, title: n.title })}
          </Heading>
          <Stack gap="1.5" mb={n.rows.length ? "3" : "0"}>
            {n.paragraphs.map((p, i) => (
              <Text key={i} textStyle="sm" color="ink" whiteSpace="pre-wrap">
                {p}
              </Text>
            ))}
          </Stack>
          {n.id === "general" && onEditGeneral && (
            <Button size="xs" variant="outline" mt="2" onClick={onEditGeneral} css={{ "@media print": { display: "none" } }}>
              <icons.edit />
              {t("v2.reports.calk.general.edit")}
            </Button>
          )}
          {n.rows.length > 0 && n.total && (
            <Statement.Root
              columns={(n.columns ?? [t("v2.reports.calk.amount")]).map((label, i) => ({ id: `c${i}`, label }))}
              data-testid={`calk-note-${n.n}`}
            >
              <Statement.Columns>
                {n.rows.map((r) => (
                  <Statement.Line key={r.id} label={r.sub ? `${r.label} (${r.sub})` : r.label} values={r.values} />
                ))}
                <Statement.Total label={n.total.label} values={n.total.values} />
              </Statement.Columns>
            </Statement.Root>
          )}
        </Box>
      ))}
      <Stack gap="1" data-testid="statement-notes">
        {footer.map((f) => (
          <Text key={f} textStyle="xs" color="ink.muted">
            {f}
          </Text>
        ))}
      </Stack>
    </Stack>
  );
}
