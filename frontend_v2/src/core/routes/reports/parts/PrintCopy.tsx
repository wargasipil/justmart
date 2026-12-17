import { Box, Portal } from "@chakra-ui/react";
import { longDate, Statement, type StatementPrintHandle, type StatementSigner, todayOf } from "@wargasipil/san-ui-kit";
import type { ReactNode, Ref } from "react";
import { useTranslation } from "react-i18next";

import { useAppTitle } from "../../../queries/settings";
import { useLang } from "../../suppliers/format";
import { useStatementSettings } from "../queries";

export interface Letterhead {
  company: { name: string; address?: string; taxId?: string };
  signers: StatementSigner[];
}

// useLetterhead is the paper copy's letterhead and signature from the
// statement settings: the shop's name, its address and NPWP, and one signer
// (the title, "Pemilik" when none is set, and the name).
export function useLetterhead(): Letterhead {
  const { t } = useTranslation();
  const name = useAppTitle();
  const s = useStatementSettings().data;
  return {
    company: { name, address: s?.address.trim() || undefined, taxId: s?.npwp.trim() || undefined },
    signers: [{ role: s?.signerTitle.trim() || t("v2.reports.print.signer"), name: s?.signerName.trim() || undefined }],
  };
}

interface PrintCopyProps {
  final: boolean;
  handle: Ref<StatementPrintHandle>;
  children: ReactNode;
}

// PrintCopy is the paper copy Download PDF prints (Statement.Print: the
// letterhead with the shop's name, address and NPWP, the statement, the
// signature block, Draft or Final in the footer). It is hidden on screen and
// mounted at the end of the body, so the kit's print style sheet can lay it
// out from the page's top left; handle.print() opens the browser's print
// dialog ("Save as PDF").
export function PrintCopy({ final, handle, children }: PrintCopyProps) {
  const lang = useLang();
  const { company, signers } = useLetterhead();
  return (
    <Portal>
      <Box display="none" css={{ "@media print": { display: "block" } }} aria-hidden>
        <Statement.Print company={company} signers={signers} final={final} printedAt={longDate(todayOf(), lang)} handle={handle}>
          {children}
        </Statement.Print>
      </Box>
    </Portal>
  );
}

// PageBreak starts the next statement of a printed package on a new page.
export function PageBreak({ children }: { children: ReactNode }) {
  return <Box css={{ breakBefore: "page", pageBreakBefore: "always" }}>{children}</Box>;
}
