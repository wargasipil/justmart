import { useAuth } from "../../lib/auth";
import { canManageMoney } from "../../lib/roles";

// useCanWrite: the signed-in user may change money (Owner). Admin reads the
// same screens with every write button left out.
export function useCanWrite(): boolean {
  const { user } = useAuth();
  return canManageMoney(user?.role);
}
