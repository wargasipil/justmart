import { Code, ConnectError, createClient } from "@connectrpc/connect";
import { createConnectTransport } from "@connectrpc/connect-web";

import { BackupService } from "@gen/backup_iface/v1/backup_pb";

// While the owner restores a backup the server refuses every request with
// Unavailable + "maintenance.restoring" (backend internal/maintenance). The
// transport fires MAINTENANCE_EVENT on that answer and <MaintenanceScreen>
// covers the app until the restore is over, then reloads the page (every
// session is signed out by the restore, so the reload lands on sign-in).

export const MAINTENANCE_TOKEN = "maintenance.restoring";
export const MAINTENANCE_EVENT = "justmart:maintenance";

export function isMaintenanceError(err: unknown): boolean {
  return err instanceof ConnectError && err.code === Code.Unavailable && err.rawMessage === MAINTENANCE_TOKEN;
}

// The tab that runs the restore shows its own progress, not the cover.
let restoringHere = false;
export function setRestoringHere(on: boolean) {
  restoringHere = on;
}
export function announceMaintenance() {
  if (!restoringHere) window.dispatchEvent(new Event(MAINTENANCE_EVENT));
}

// GetRestoreStatus is public: polled without a token (the user's token may be
// the very thing the restore invalidates).
export const restoreStatusClient = createClient(BackupService, createConnectTransport({ baseUrl: "/api" }));
