import type { RouteObject } from "react-router";

import ProfilePage from "./ProfilePage";

// Profil saya: every signed-in role.
export const routes: RouteObject[] = [{ path: "profile", element: <ProfilePage /> }];
