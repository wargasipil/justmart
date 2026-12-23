import { Badge, Button, chakra, Flex, Link, Menu, Portal } from "@chakra-ui/react";
import { confirm, SettingsPage } from "@wargasipil/san-ui-kit";
import { notify } from "../../../lib/notify";
import { CameraIcon, LockIcon, Trash2Icon } from "lucide-react";
import { useRef } from "react";
import { useTranslation } from "react-i18next";
import { Link as RouterLink } from "react-router";

import type { User } from "@gen/user_iface/v1/users_pb";
import { Role } from "@gen/auth_iface/v1/policy_pb";

import { useAuth } from "../../../lib/auth";
import { describeError, errorCode } from "../../../lib/errors";
import { displayName, roleKey } from "../../../lib/roles";
import { ImageRenditionError } from "../../productDetail/imageRenditions";
import { initials } from "../model";
import { useDeleteAvatar, useMyAvatar, useUploadAvatar } from "../queries";

const K = "v2.profile.";

// AccountCard tops the profile: the photo (or the initials) with Ganti foto,
// the name, email and role, read-only, and a lock note saying who changes
// them: the owner on the Pengguna page, anyone else asks the owner. A
// picture can be removed from Ganti foto's menu.
export function AccountCard({ user }: { user: User }) {
  const { t } = useTranslation();
  const { refreshUser } = useAuth();
  const file = useRef<HTMLInputElement>(null);
  const version = Number(user.avatarUpdatedAt ?? 0n);
  const photo = useMyAvatar(version);
  const upload = useUploadAvatar();
  const remove = useDeleteAvatar();
  const owner = user.role === Role.OWNER;
  const name = displayName(user);

  const pick = async (f: File) => {
    try {
      await upload.mutateAsync(f);
      await refreshUser();
      notify(t(`${K}photoChanged`), "success");
    } catch (err) {
      const msg = err instanceof ImageRenditionError ? t(err.i18nKey) : describeError(err);
      notify.failed({ title: t(`${K}photoFailed`), description: msg, code: errorCode(err), error: err });
    }
  };

  return (
    <SettingsPage.Card label={t(`${K}account`)} data-testid="prof-account">
      <Flex align="center" gap={{ base: "3", md: "4" }}>
        <chakra.span
          display="flex"
          alignItems="center"
          justifyContent="center"
          flexShrink={0}
          boxSize={{ base: "14", md: "16" }}
          rounded="full"
          overflow="hidden"
          bg="brand.subtle"
          color="brand.fg"
          textStyle="xl"
          fontWeight="bold"
          aria-hidden="true"
        >
          {photo.data ? <chakra.img src={photo.data} alt="" boxSize="full" objectFit="cover" /> : initials(name)}
        </chakra.span>
        <chakra.div flex="1" minW="0">
          <chakra.div fontWeight="semibold" textStyle="lg" truncate>
            {name}
          </chakra.div>
          <Flex align="center" gap="1.5" flexWrap="wrap" textStyle="sm" color="ink.muted">
            <chakra.span minW="0" maxW="full" truncate>
              {user.email}
            </chakra.span>
            <chakra.span aria-hidden="true" display={{ base: "none", md: "inline" }}>
              ·
            </chakra.span>
            <Badge size="sm" colorPalette="brand" variant="subtle">
              {t(`dashboard.roles.${roleKey(user.role)}`)}
            </Badge>
          </Flex>
        </chakra.div>
        {version > 0 ? (
          <Menu.Root>
            <Menu.Trigger asChild>
              <Button size="sm" variant="outline" flexShrink={0} loading={upload.isPending || remove.isPending}>
                <CameraIcon aria-hidden="true" />
                <chakra.span display={{ base: "none", md: "inline" }}>{t(`${K}changePhoto`)}</chakra.span>
                <chakra.span display={{ base: "inline", md: "none" }}>{t(`${K}photoShort`)}</chakra.span>
              </Button>
            </Menu.Trigger>
            <Portal>
              <Menu.Positioner>
                <Menu.Content>
                  <Menu.Item value="upload" onClick={() => file.current?.click()}>
                    <CameraIcon aria-hidden="true" />
                    {t(`${K}uploadPhoto`)}
                  </Menu.Item>
                  <Menu.Item
                    value="remove"
                    color="red.fg"
                    onClick={() =>
                      void confirm({
                        title: t(`${K}removePhoto`),
                        description: t(`${K}removePhotoText`),
                        destructive: true,
                        confirmLabel: t(`${K}removePhoto`),
                        onConfirm: async () => {
                          await remove.mutateAsync();
                          await refreshUser();
                          notify(t(`${K}photoRemoved`), "success");
                        },
                      })
                    }
                  >
                    <Trash2Icon aria-hidden="true" />
                    {t(`${K}removePhoto`)}
                  </Menu.Item>
                </Menu.Content>
              </Menu.Positioner>
            </Portal>
          </Menu.Root>
        ) : (
          <Button size="sm" variant="outline" flexShrink={0} loading={upload.isPending} onClick={() => file.current?.click()}>
            <CameraIcon aria-hidden="true" />
            <chakra.span display={{ base: "none", md: "inline" }}>{t(`${K}changePhoto`)}</chakra.span>
            <chakra.span display={{ base: "inline", md: "none" }}>{t(`${K}photoShort`)}</chakra.span>
          </Button>
        )}
        <chakra.input
          ref={file}
          type="file"
          accept="image/jpeg,image/png,image/webp"
          display="none"
          aria-label={t(`${K}changePhoto`)}
          onChange={(e) => {
            const f = e.currentTarget.files?.[0];
            e.currentTarget.value = "";
            if (f) void pick(f);
          }}
        />
      </Flex>
      <Flex align="flex-start" gap="2" mt="4" textStyle="sm" color="ink.muted" data-testid="prof-lock">
        <chakra.span pt="0.5" flexShrink={0} display="inline-flex">
          <LockIcon size={14} aria-hidden="true" />
        </chakra.span>
        <chakra.span>
          {owner ? t(`${K}lockOwner`) : t(`${K}lockOther`)}{" "}
          {owner && (
            <Link asChild color="brand.fg" fontWeight="medium">
              <RouterLink to={`/users/${user.id}`}>{t(`${K}openUsers`)}</RouterLink>
            </Link>
          )}
        </chakra.span>
      </Flex>
    </SettingsPage.Card>
  );
}
