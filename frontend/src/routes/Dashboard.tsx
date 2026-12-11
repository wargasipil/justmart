import { Box } from "@chakra-ui/react";
import { useTranslation } from "react-i18next";

import PageHeader from "../components/PageHeader";
import { Role } from "../gen/auth_iface/v1/policy_pb";
import { useAuth } from "../lib/auth";
import { roleKey } from "../lib/roles";
import InventoryHealth from "./dashboard/InventoryHealth";
import MyShift from "./dashboard/MyShift";
import OwnerHealth from "./dashboard/OwnerHealth";

// The role-keyed Dashboard: one section per role (routes/dashboard/).
export default function Dashboard() {
  const { t } = useTranslation();
  const { user } = useAuth();

  return (
    <Box>
      <PageHeader
        title={`${t("dashboard.welcome")}${user?.name ? `, ${user.name}` : ""}`}
        description={
          user
            ? `${t("dashboard.signedInAs")} ${user.email} (${t(
                `dashboard.roles.${roleKey(user.role)}`,
              )})`
            : undefined
        }
      />
      {user?.role === Role.OWNER && <OwnerHealth />}
      {user?.role === Role.PHARMACIST && <InventoryHealth />}
      {(user?.role === Role.CASHIER || user?.role === Role.APOTEKER) && (
        <MyShift cashierUserId={user.id} />
      )}
    </Box>
  );
}
