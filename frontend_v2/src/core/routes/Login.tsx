import { useState } from "react";
import { Field, Flex, Input, InputGroup, Link } from "@chakra-ui/react";
import { Code, ConnectError } from "@connectrpc/connect";
import { AuthLayout, BusyButton, FormAlert, icons, PasswordInput, SanForm, SanIcon } from "@wargasipil/san-ui-kit";
import { notify } from "../lib/notify";
import { useTranslation } from "react-i18next";
import { Navigate, Link as RouterLink, useLocation, useNavigate } from "react-router";

import { AppIcon } from "../app/AppIcon";
import { useAuth } from "../lib/auth";
import { describeError, errorCode } from "../lib/errors";
import { formatTypedError, typedErrors } from "../lib/typedErrors";
import { useAppTitle } from "../queries/settings";

// Login is the kit's sign-in page (AuthLayout: no shell, a centred card on
// desktop, full width on phones, theme + language switches top right) with
// Justmart's own fields: email and password only. Justmart has no
// self-registration and no Google sign-in, so those parts of the kit page are
// left out. "Lupa kata sandi?" opens /reset, where a one-time token the owner
// made (Pengguna › Kata sandi › Buat token) sets a new password; there is no
// reset by email.
//
// Wrong credentials, a locked-out email and a turned-off account are answers,
// shown in the form; anything else is a failed request, shown as a toast.
export default function Login() {
  const { t } = useTranslation();
  const { user, login } = useAuth();
  const appTitle = useAppTitle();
  const navigate = useNavigate();
  const location = useLocation();
  const [error, setError] = useState<{ text: string; password: boolean } | null>(null);

  const back = (location.state as { from?: string } | null)?.from ?? "/";
  if (user) return <Navigate to={back} replace />;

  const submit = async ({ data }: { data: FormData }) => {
    setError(null);
    try {
      await login(String(data.get("email") ?? "").trim(), String(data.get("password") ?? ""));
      navigate(back, { replace: true });
    } catch (err) {
      // A typed refusal (docs/errors.md) says itself, with its data (how long
      // a locked-out email waits). Wrong email and wrong password read the
      // same, so the form never tells whether an email has an account.
      const typed = typedErrors(err)[0];
      if (typed && typed.group === "authService") {
        setError({ text: formatTypedError(typed), password: typed.case === "invalidCredentials" });
        return;
      }
      const code = err instanceof ConnectError ? err.code : undefined;
      if (code === Code.Unauthenticated || code === Code.InvalidArgument) {
        setError({ text: t("auth.invalidCredentials"), password: true });
      } else if (code === Code.ResourceExhausted) {
        setError({ text: t("v2.auth.tooManyTries"), password: false });
      } else if (code === Code.PermissionDenied) {
        setError({ text: t("v2.auth.disabled"), password: false });
      } else {
        notify.failed({ title: t("v2.auth.failed"), description: describeError(err), code: errorCode(err), error: err });
      }
    }
  };

  return (
    <AuthLayout logo={<AppIcon size="12" />} title={appTitle} subtitle={t("v2.auth.subtitle")}>
      <SanForm onSubmit={submit} noValidate>
        {error && <FormAlert>{error.text}</FormAlert>}
        <Field.Root required>
          <Field.Label>{t("auth.email")}</Field.Label>
          <InputGroup startElement={<SanIcon name="email" color="ink.muted" />}>
            <Input name="email" type="email" size="lg" autoComplete="username" autoFocus />
          </InputGroup>
        </Field.Root>
        <Field.Root required invalid={error?.password ?? false}>
          <Field.Label>{t("auth.password")}</Field.Label>
          <PasswordInput name="password" autoComplete="current-password" />
        </Field.Root>
        <Flex justify="flex-end">
          <Link asChild color="brand.fg" fontWeight="semibold" textStyle="sm" minH="11">
            <RouterLink to="/reset" data-testid="login-forgot">
              {t("v2.auth.forgot")}
            </RouterLink>
          </Link>
        </Flex>
        <BusyButton type="submit" colorPalette="brand" size="lg" busyLabel={t("auth.signIn")}>
          <icons.signIn /> {t("auth.signIn")}
        </BusyButton>
      </SanForm>
    </AuthLayout>
  );
}
