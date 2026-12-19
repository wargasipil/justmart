import { useAuth } from "../../../core/lib/auth";
import { hasRole, MANAGERS } from "../../../core/lib/roles";
import DashboardPage from "../../../core/routes/dashboard/DashboardPage";
import RestoDashboard from "./RestoDashboard";

// The restaurant's Dasbor (card R10): the owner and the admin get the
// restaurant dashboard (mockup resto_dash_1); a Kasir keeps core's small
// own-performance dashboard (the accepted dash_1 rule).
export default function DashboardSwitch() {
  const { user } = useAuth();
  return hasRole(user?.role, MANAGERS) ? <RestoDashboard /> : <DashboardPage />;
}
