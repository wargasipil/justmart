import type { Meta } from "@storybook/react";

import type AccountDetail from "../../../../routes/finance/AccountDetail";
import { screenRender, withShell } from "../../../frames";
import * as scenario from "../../../scenarios/financeAccountDetail";
import { MOBILE, SCREEN } from "../../../viewports";

// One Keuangan account as a whole screen of the mobile version (390px): no rail — the bottom bar ([Home | current page] · Menu · Profile) is the nav.
// The real AppShell wraps the page, so this is the app as a user sees it.
// Data + states live in scenarios/financeAccountDetail.tsx (over the writeable fake server
// in scenarios/financeShop.ts); the shell's own reads are added by withShell.

const meta = {
  title: "screens/mobile/pages/finance/AccountDetail",
  ...scenario.meta,
  render: screenRender(scenario.routes),
  globals: MOBILE,
  parameters: { ...withShell(scenario.meta).parameters, ...SCREEN },
} satisfies Meta<typeof AccountDetail>;

export default meta;

export const Owner = withShell(scenario.stories.Owner);
export const Admin = withShell(scenario.stories.Admin);
export const Bank = withShell(scenario.stories.Bank);
export const BelowZero = withShell(scenario.stories.BelowZero);
export const Archived = withShell(scenario.stories.Archived);
export const Loading = withShell(scenario.stories.Loading);
export const NotFound = withShell(scenario.stories.NotFound);
