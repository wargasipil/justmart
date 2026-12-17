import { Badge, chakra, Stack } from "@chakra-ui/react";
import { StatusBadge } from "@wargasipil/san-ui-kit";
import type { ReactNode } from "react";
import { useTranslation } from "react-i18next";

import type { Role } from "@gen/auth_iface/v1/policy_pb";
import type { User } from "@gen/user_iface/v1/users_pb";

import { useAvatar } from "../queries";
import { initialsOf, nameOf, roleName } from "../words";

type Size = "sm" | "md" | "lg";
const BOX: Record<Size, string> = { sm: "8", md: "10", lg: "full" };
const TEXT: Record<Size, string> = { sm: "xs", md: "sm", lg: "lg" };

// UserPicture: the person's photo (THUMB rendition, fetched only when they
// have one), else their initials in a soft brand square (kit Initials).
export function UserPicture({ u, size = "sm" }: { u: User; size?: Size }) {
  const avatar = useAvatar(u.id, Number(u.avatarUpdatedAt));
  const name = nameOf(u);
  const src = avatar.data ?? "";
  return (
    <chakra.span
      aria-hidden
      display="inline-flex"
      alignItems="center"
      justifyContent="center"
      flexShrink={0}
      boxSize={BOX[size]}
      rounded="md"
      overflow="hidden"
      bg="brand.subtle"
      color="brand.fg"
      fontWeight="bold"
      textStyle={TEXT[size]}
    >
      {src ? <chakra.img src={src} alt="" boxSize="full" objectFit="cover" /> : initialsOf(name)}
    </chakra.span>
  );
}

// PersonCell leads a row and a card: the picture, the name and small muted
// lines under it (the email first).
export function PersonCell({ u, lines, size = "sm" }: { u: User; lines: readonly ReactNode[]; size?: "sm" | "md" }) {
  return (
    <chakra.span display="flex" alignItems="center" gap="3" minW="0">
      <UserPicture u={u} size={size} />
      <Stack as="span" gap="0" minW="0">
        <chakra.span color="ink" fontWeight={size === "md" ? "semibold" : "medium"} truncate>
          {nameOf(u)}
        </chakra.span>
        {lines.map((line, i) => (
          <chakra.span key={i} textStyle="xs" color="ink.muted" truncate>
            {line}
          </chakra.span>
        ))}
      </Stack>
    </chakra.span>
  );
}

// RoleBadge names the role in the brand's soft colour (a role is not a state).
export function RoleBadge({ role }: { role: Role }) {
  const { t } = useTranslation();
  return (
    <Badge colorPalette="brand" variant="subtle" size="md">
      {roleName(t, role)}
    </Badge>
  );
}

// UserStatusBadge: Aktif in green, Tidak aktif in grey.
export function UserStatusBadge({ active }: { active: boolean }) {
  const { t } = useTranslation();
  return <StatusBadge status={active ? "passed" : "skipped"} label={active ? t("common.active") : t("common.inactive")} />;
}
