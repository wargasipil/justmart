import type { RouteObject } from "react-router";

import UserDetailPage from "./UserDetailPage";
import UsersPage from "./UsersPage";

// The Users screen (Pengguna). OWNER only — the router's page gate does that.
export const routes: RouteObject[] = [
  { path: "users", element: <UsersPage /> },
  { path: "users/:id", element: <UserDetailPage /> },
];
