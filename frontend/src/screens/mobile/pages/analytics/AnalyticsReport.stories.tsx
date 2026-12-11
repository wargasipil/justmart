import type { Meta } from "@storybook/react";

import type AnalyticsReport from "../../../../routes/analytics/AnalyticsReport";
import { screenRender, withShell } from "../../../frames";
import * as scenario from "../../../scenarios/analytics";
import { MOBILE, SCREEN } from "../../../viewports";

// Analytics as a whole screen of the mobile version (390px): no rail — the bottom bar ([Home | current page] · Menu ·
// Profile) is the nav. The table becomes one block per row and the sort a select in the filter bar, so nothing
// scrolls sideways; the pager is Load more while another page follows.
// Data + states live in scenarios/analytics.tsx; the shell's own reads are added by withShell.

const meta = {
  title: "screens/mobile/pages/analytics/AnalyticsReport",
  ...scenario.meta,
  render: screenRender(scenario.routes),
  globals: MOBILE,
  parameters: { ...withShell(scenario.meta).parameters, ...SCREEN },
} satisfies Meta<typeof AnalyticsReport>;

export default meta;

export const Owner = withShell(scenario.stories.Owner);
export const ProductRanking = withShell(scenario.stories.ProductRanking);
export const Refunds = withShell(scenario.stories.Refunds);
export const Accounts = withShell(scenario.stories.Accounts);
export const Graph = withShell(scenario.stories.Graph);
export const GraphByProduct = withShell(scenario.stories.GraphByProduct);
export const NoMetric = withShell(scenario.stories.NoMetric);
export const Empty = withShell(scenario.stories.Empty);
export const RangeTooLong = withShell(scenario.stories.RangeTooLong);
export const Loading = withShell(scenario.stories.Loading);
export const LoadFailed = withShell(scenario.stories.LoadFailed);
