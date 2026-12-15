import { chakra, HStack, Stack, Table } from "@chakra-ui/react";
import { CheckIcon } from "lucide-react";
import { useTranslation } from "react-i18next";

import type { Role } from "@gen/auth_iface/v1/policy_pb";

import { can, type Right } from "../access";
import { roleName } from "../words";

const heading = {
  textStyle: "xs",
  fontWeight: "semibold",
  textTransform: "uppercase",
  letterSpacing: "wider",
  whiteSpace: "nowrap",
} as const;

// RightMark: a green check when the role has the right, a muted dash when
// not; screen readers hear "Boleh" / "Tidak boleh".
export function RightMark({ yes }: { yes: boolean }) {
  const { t } = useTranslation();
  return (
    <chakra.span
      role="img"
      aria-label={yes ? t("v2.users.access.yes") : t("v2.users.access.no")}
      display="inline-flex"
      verticalAlign="middle"
      color={yes ? "green.fg" : "fg.subtle"}
    >
      {yes ? <CheckIcon size={16} strokeWidth={2.5} aria-hidden /> : <chakra.span aria-hidden>—</chakra.span>}
    </chakra.span>
  );
}

// AccessMatrix: a row per right, a column per role; the person's own role
// column tinted in the brand's soft colour. Scrolls sideways when narrow.
export function AccessMatrix({ role, roles, rights }: { role: Role; roles: readonly Role[]; rights: readonly Right[] }) {
  const { t } = useTranslation();
  const mine = (r: Role) => r === role;
  return (
    <Table.ScrollArea borderWidth="1px" borderColor="border" rounded="lg" bg="surface">
      <Table.Root size="sm" minW="lg" aria-label={t("v2.users.access.label")} css={{ "& :is(td, th)": { borderColor: "border" } }}>
        <Table.Header>
          <Table.Row bg="transparent">
            <Table.ColumnHeader {...heading} color="ink.muted" py="3">
              {t("v2.users.access.right")}
            </Table.ColumnHeader>
            {roles.map((r) => (
              <Table.ColumnHeader
                key={r}
                {...heading}
                textAlign="center"
                color={mine(r) ? "brand.fg" : "ink.muted"}
                bg={mine(r) ? "brand.subtle" : undefined}
                aria-current={mine(r) ? "true" : undefined}
              >
                {roleName(t, r)}
              </Table.ColumnHeader>
            ))}
          </Table.Row>
        </Table.Header>
        <Table.Body>
          {rights.map((right) => (
            <Table.Row key={right.key} bg="transparent">
              <Table.Cell color="ink" py="2.5">
                {t(`v2.users.right.${right.key}`)}
              </Table.Cell>
              {roles.map((r) => (
                <Table.Cell key={r} textAlign="center" bg={mine(r) ? "brand.subtle" : undefined}>
                  <RightMark yes={can(r, right)} />
                </Table.Cell>
              ))}
            </Table.Row>
          ))}
        </Table.Body>
      </Table.Root>
    </Table.ScrollArea>
  );
}

// RoleRights: the matrix on a phone — only the person's own role, as a list.
export function RoleRights({ role, rights }: { role: Role; rights: readonly Right[] }) {
  const { t } = useTranslation();
  const title = t("v2.users.access.ofRole", { role: roleName(t, role) });
  return (
    <Stack as="section" gap="0" borderWidth="1px" borderColor="border" rounded="lg" bg="surface" aria-label={title}>
      <chakra.h3 px="3" py="2.5" {...heading} color="brand.fg">
        {title}
      </chakra.h3>
      <chakra.ul listStyleType="none" m="0" p="0">
        {rights.map((right) => (
          <HStack as="li" key={right.key} justify="space-between" px="3" minH="11" borderTopWidth="1px" borderColor="border">
            <chakra.span color="ink">{t(`v2.users.right.${right.key}`)}</chakra.span>
            <RightMark yes={can(role, right)} />
          </HStack>
        ))}
      </chakra.ul>
    </Stack>
  );
}
