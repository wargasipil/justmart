import { Stack, Text } from "@chakra-ui/react";
import { Statement, type StatementModel, type StatementModelOpenDetails } from "@wargasipil/san-ui-kit";

export interface StatementViewProps {
  model: StatementModel;
  company: string;
  heading: string;
  // period is the period line ("Untuk bulan Desember 2026", "Per 31 Desember 2026").
  period: string;
  // notes are the small muted lines under the statement (the SAK EMKM /
  // accountant line first).
  notes: readonly string[];
  // onOpen opens a line's CaLK note (on screen only: the paper copy has no
  // buttons).
  onOpen?(details: StatementModelOpenDetails): void;
}

// StatementView is the statement as on screen and on paper: the centred
// heading (shop name, title, period, "dalam Rupiah"), the rows of the model
// (with the balance check when the model has one), and the notes under it.
export function StatementView({ model, company, heading, period, notes, onOpen }: StatementViewProps) {
  return (
    <Stack gap="3">
      <Statement.Root columns={model.columns} change={model.change}>
        <Statement.Heading company={company} title={heading} period={period} />
        <Statement.Model model={model} onOpen={onOpen} />
      </Statement.Root>
      <Stack gap="1" data-testid="statement-notes">
        {notes.map((note) => (
          <Text key={note} textStyle="xs" color="ink.muted">
            {note}
          </Text>
        ))}
      </Stack>
    </Stack>
  );
}
