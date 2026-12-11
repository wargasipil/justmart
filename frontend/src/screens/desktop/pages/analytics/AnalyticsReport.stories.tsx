import type { Meta } from "@storybook/react";

import type AnalyticsReport from "../../../../routes/analytics/AnalyticsReport";
import { screenRender, withShell } from "../../../frames";
import * as scenario from "../../../scenarios/analytics";
import { DESKTOP, SCREEN } from "../../../viewports";

// Analytics as a whole screen of the desktop version (1440px): the fixed sidebar rail beside the page.
// The real AppShell wraps the page, so this is the app as a user sees it.
// Data + states live in scenarios/analytics.tsx (over the fake shop in routes/dev/analyticsFixtures.ts);
// the shell's own reads are added by withShell.

const meta = {
  title: "screens/desktop/pages/analytics/AnalyticsReport",
  ...scenario.meta,
  render: screenRender(scenario.routes),
  globals: DESKTOP,
  parameters: { ...withShell(scenario.meta).parameters, ...SCREEN },
} satisfies Meta<typeof AnalyticsReport>;

export default meta;

export const Owner = withShell(scenario.stories.Owner);
export const ProductRanking = withShell(scenario.stories.ProductRanking);
export const ByCashier = withShell(scenario.stories.ByCashier);
export const ByCustomer = withShell(scenario.stories.ByCustomer);
export const Refunds = withShell(scenario.stories.Refunds);
export const Accounts = withShell(scenario.stories.Accounts);
export const AccountsByDay = withShell(scenario.stories.AccountsByDay);
export const FilteredByCustomer = withShell(scenario.stories.FilteredByCustomer);
export const Graph = withShell(scenario.stories.Graph);
export const GraphByProduct = withShell(scenario.stories.GraphByProduct);
export const Monthly = withShell(scenario.stories.Monthly);
export const Admin = withShell(scenario.stories.Admin);
export const NoMetric = withShell(scenario.stories.NoMetric);
export const Empty = withShell(scenario.stories.Empty);
export const EmptyProducts = withShell(scenario.stories.EmptyProducts);
export const RangeTooLong = withShell(scenario.stories.RangeTooLong);
export const Loading = withShell(scenario.stories.Loading);
export const LoadFailed = withShell(scenario.stories.LoadFailed);
