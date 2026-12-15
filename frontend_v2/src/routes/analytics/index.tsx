import type { RouteObject } from "react-router";

import AnalyticsPage from "./AnalyticsPage";

// Analitik (owner and admin). The old frontend's /analytics/<page> paths
// (daily, product, user, and the oldest sales / margins / ...) land here too:
// the page reads the view from ?view=, and from the old path's last part.
export const routes: RouteObject[] = [
  { path: "analytics", element: <AnalyticsPage /> },
  { path: "analytics/:legacy", element: <AnalyticsPage /> },
];
