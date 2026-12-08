import type { Meta } from "@storybook/react";

import type FinanceReport from "../../../../routes/finance/FinanceReport";
import { screenRender, withShell } from "../../../frames";
import * as scenario from "../../../scenarios/financeReport";
import { DESKTOP, SCREEN } from "../../../viewports";

// Keuangan ▸ Laporan as a whole screen of the desktop version (1440px): the fixed sidebar rail beside the page.
// The real AppShell wraps the page, so this is the app as a user sees it.
// Data + states live in scenarios/financeReport.tsx (over the writeable fake server
// in scenarios/financeShop.ts); the shell's own reads are added by withShell.

const meta = {
  title: "screens/desktop/pages/finance/FinanceReport",
  ...scenario.meta,
  render: screenRender(scenario.routes),
  globals: DESKTOP,
  parameters: { ...withShell(scenario.meta).parameters, ...SCREEN },
} satisfies Meta<typeof FinanceReport>;

export default meta;

export const Owner = withShell(scenario.stories.Owner);
export const Admin = withShell(scenario.stories.Admin);
export const Empty = withShell(scenario.stories.Empty);
export const Loading = withShell(scenario.stories.Loading);
export const LoadFailed = withShell(scenario.stories.LoadFailed);
