import { Navigate, type RouteObject, useParams } from "react-router";

import SettingsScreen from "./SettingsScreen";

// The old frontend's tabs were paths (/settings/units, /settings/tunnel);
// they open the same section here.
function OldTab() {
  const { tab } = useParams();
  return <Navigate to={`/settings?section=${encodeURIComponent(tab === "tunnel" ? "remote" : (tab ?? ""))}`} replace />;
}

// Pengaturan (OWNER; the router's page gate).
export const routes: RouteObject[] = [
  { path: "settings", element: <SettingsScreen /> },
  { path: "settings/:tab", element: <OldTab /> },
];
