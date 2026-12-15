import { Button, Stack, Text, useBreakpointValue } from "@chakra-ui/react";
import { DetailPage } from "@wargasipil/san-ui-kit";
import { ChevronDownIcon, ChevronUpIcon } from "lucide-react";
import { useState } from "react";
import { useTranslation } from "react-i18next";

import type { User } from "@gen/user_iface/v1/users_pb";

import { useBusinessMode } from "../../../queries/settings";
import { matrixRights, matrixRoles } from "../access";
import { firstName, nameOf, roleName } from "../words";
import { AccessMatrix, RoleRights } from "./AccessMatrix";

// A mark that stands for the role in the lead line, so the role can be bold
// wherever the language puts it.
const ROLE = "\u0001";

// AccessPanel is the "Peran & akses" tab: a line saying the person's role and
// that access follows it (changed with Ubah peran), then the read-only matrix
// of what every Justmart role may do, the person's column tinted. On phones
// the person's own role as a list, and "Bandingkan peran" opens the matrix.
export function AccessPanel({ u }: { u: User }) {
  const { t } = useTranslation();
  const { isPharmacy } = useBusinessMode();
  const phone = useBreakpointValue({ base: true, md: false }, { ssr: false }) ?? false;
  const [compare, setCompare] = useState(false);
  const roles = matrixRoles(isPharmacy, u.role);
  const rights = matrixRights(isPharmacy, u.role);
  const [before, after] = t("v2.users.access.lead", { name: firstName(nameOf(u)), role: ROLE }).split(ROLE);
  const matrix = <AccessMatrix role={u.role} roles={roles} rights={rights} />;

  return (
    <DetailPage.Panel value="access">
      <Text color="ink.muted" mb="4">
        {before}
        <Text as="b" color="ink">
          {roleName(t, u.role)}
        </Text>
        {after}
      </Text>
      {phone ? (
        <Stack gap="3">
          <RoleRights role={u.role} rights={rights} />
          <Button variant="outline" alignSelf="start" aria-expanded={compare} onClick={() => setCompare((c) => !c)}>
            {compare ? <ChevronUpIcon /> : <ChevronDownIcon />}
            {t("v2.users.access.compare")}
          </Button>
          {compare && matrix}
        </Stack>
      ) : (
        matrix
      )}
    </DetailPage.Panel>
  );
}
