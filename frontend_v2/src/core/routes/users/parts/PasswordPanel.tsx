import { Button, Heading, HStack, Stack, Text } from "@chakra-ui/react";
import { DetailPage } from "@wargasipil/san-ui-kit";
import { KeyRoundIcon, TicketIcon, UserRoundIcon } from "lucide-react";
import type { ReactNode } from "react";
import { useTranslation } from "react-i18next";
import { useNavigate } from "react-router";

import type { User } from "@gen/user_iface/v1/users_pb";

import type { UserActions } from "../useUserActions";
import { nameOf } from "../words";

// PasswordPanel is the "Kata sandi" tab. The owner either sets a new password
// for the person (ChangePassword) or issues a one-time reset token
// (IssuePasswordResetToken, valid 24 h) to hand over in person. The kit
// example's "password last changed" line and sessions list are left out:
// Justmart stores neither for the UI. The owner's own password is changed on
// the profile page (it needs the current one).
export function PasswordPanel({ u, actions }: { u: User; actions: UserActions }) {
  const { t } = useTranslation();
  const navigate = useNavigate();
  const name = nameOf(u);

  let body: ReactNode;
  if (actions.isSelf(u)) {
    body = (
      <Block icon={<UserRoundIcon />} title={t("v2.users.pw.selfTitle")} text={t("v2.users.pw.selfText")}>
        <Button variant="outline" size="sm" onClick={() => navigate("/profile")}>
          {t("nav.profile")}
        </Button>
      </Block>
    );
  } else if (!u.active) {
    body = <Text color="ink.muted">{t("v2.users.pw.inactive", { name })}</Text>;
  } else {
    body = (
      <Stack gap="4">
        <Block icon={<KeyRoundIcon />} title={t("users.changePassword")} text={t("v2.users.pw.setText", { name })}>
          <Button colorPalette="brand" size="sm" onClick={() => actions.setPassword(u)}>
            {t("users.changePassword")}
          </Button>
        </Block>
        <Block icon={<TicketIcon />} title={t("v2.users.row.token")} text={t("v2.users.pw.tokenText", { name })}>
          <Button variant="outline" size="sm" onClick={() => actions.issueToken(u)}>
            {t("v2.users.token.confirm")}
          </Button>
        </Block>
      </Stack>
    );
  }

  return (
    <DetailPage.Panel value="password">
      <Stack gap="4">
        {body}
        <Text textStyle="sm" color="ink.muted">
          {t("v2.users.pw.sessionsNote")}
        </Text>
      </Stack>
    </DetailPage.Panel>
  );
}

function Block({ icon, title, text, children }: { icon: ReactNode; title: string; text: string; children: ReactNode }) {
  return (
    <Stack gap="2" p="4" borderWidth="1px" borderColor="border" rounded="lg" bg="surface">
      <HStack gap="2" color="ink">
        {icon}
        <Heading as="h3" textStyle="md" fontWeight="semibold">
          {title}
        </Heading>
      </HStack>
      <Text color="ink.muted">{text}</Text>
      <HStack>{children}</HStack>
    </Stack>
  );
}
