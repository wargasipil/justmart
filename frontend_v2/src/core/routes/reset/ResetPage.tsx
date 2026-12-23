import { useState } from "react";
import { Button, chakra, Field, Input, Link } from "@chakra-ui/react";
import { ConnectError } from "@connectrpc/connect";
import { AuthLayout, BusyButton, FormAlert, icons, PasswordInput, SanForm } from "@wargasipil/san-ui-kit";
import { notify } from "../../lib/notify";
import { CheckIcon, CircleIcon } from "lucide-react";
import { useTranslation } from "react-i18next";
import { Link as RouterLink, useLocation, useNavigate } from "react-router";

import { AppIcon } from "../../app/AppIcon";
import { userClient } from "../../lib/clients";
import { describeError, errorCode } from "../../lib/errors";
import { checkReset, RESET_RULES, type ResetField, resetRefusal, resetRules, type TokenProblem, tokenFromSearch } from "./model";

const K = "v2.reset.";

// ResetPage is /reset: someone who cannot sign in makes a new password with
// the one-time token the owner made for them (Pengguna › Kata sandi › Buat
// token; RedeemPasswordResetToken). The owner's link opens it with the token
// filled in; "Lupa kata sandi?" on the sign-in page opens it empty, for a
// token passed on by chat or paper. It is a kit sign-in page (AuthLayout: no
// shell, a centred card on desktop, full width on phones) and works whether
// or not this browser is signed in.
//
// A refused token (not known, already used, past its 24 hours) is an answer,
// shown above the form with what to do; anything else is a failed request,
// shown as a toast.
export default function ResetPage() {
  const { t } = useTranslation();
  const navigate = useNavigate();
  const location = useLocation();
  const [token, setToken] = useState(() => tokenFromSearch(location.search));
  const [next, setNext] = useState("");
  const [repeat, setRepeat] = useState("");
  const [errors, setErrors] = useState<Partial<Record<ResetField, string>>>({});
  const [problem, setProblem] = useState<TokenProblem>();
  const [done, setDone] = useState(false);
  const passed = resetRules(next);
  const error = (f: ResetField) => (errors[f] ? t(`${K}err.${errors[f]}`) : null);
  const back = (
    <Link asChild color="brand.fg" fontWeight="semibold">
      <RouterLink to="/login">{t(`${K}back`)}</RouterLink>
    </Link>
  );

  if (done) {
    return (
      <AuthLayout logo={<AppIcon size="12" />} icon={<icons.passed />} title={t(`${K}doneTitle`)} subtitle={t(`${K}doneText`)}>
        <Button colorPalette="brand" size="lg" onClick={() => navigate("/login", { replace: true })} data-testid="reset-to-login">
          <icons.signIn /> {t(`${K}toSignIn`)}
        </Button>
      </AuthLayout>
    );
  }

  const submit = async () => {
    setProblem(undefined);
    const found = checkReset(token, next, repeat);
    setErrors(found);
    if (Object.keys(found).length > 0) return;
    try {
      await userClient.redeemPasswordResetToken({ token: token.trim(), newPassword: next });
    } catch (err) {
      const refusal = resetRefusal(err instanceof ConnectError ? err.rawMessage : "");
      if (refusal) {
        setErrors({ [refusal.field]: refusal.key });
        setProblem(refusal.problem);
        return;
      }
      notify.failed({ title: t(`${K}failed`), description: describeError(err), code: errorCode(err), error: err });
      return;
    }
    setDone(true);
  };

  return (
    <AuthLayout logo={<AppIcon size="12" />} title={t(`${K}title`)} subtitle={t(`${K}subtitle`)} footer={back}>
      <SanForm onSubmit={submit} noValidate>
        {problem && <FormAlert data-testid="reset-problem">{t(`${K}problem.${problem}`)}</FormAlert>}
        <Field.Root required invalid={errors.token !== undefined}>
          <Field.Label>{t(`${K}token`)}</Field.Label>
          <Input
            name="token"
            size="lg"
            fontFamily="mono"
            autoComplete="one-time-code"
            spellCheck={false}
            autoFocus={token === ""}
            value={token}
            onChange={(e) => setToken(e.currentTarget.value)}
            data-testid="reset-token-input"
          />
          {errors.token ? <Field.ErrorText>{error("token")}</Field.ErrorText> : <Field.HelperText>{t(`${K}tokenHint`)}</Field.HelperText>}
        </Field.Root>
        <Field.Root required invalid={errors.next !== undefined}>
          <Field.Label>{t(`${K}next`)}</Field.Label>
          <PasswordInput
            name="next"
            autoComplete="new-password"
            autoFocus={token !== ""}
            value={next}
            onChange={(e) => setNext(e.currentTarget.value)}
            data-testid="reset-new"
          />
          <chakra.ul listStyle="none" m="0" p="0" mt="1" aria-label={t(`${K}rules`)}>
            {RESET_RULES.map((r) => (
              <chakra.li
                key={r}
                display="flex"
                alignItems="center"
                gap="1.5"
                textStyle="xs"
                color={passed[r] ? "green.fg" : "ink.muted"}
                data-passed={passed[r] ? "" : undefined}
              >
                {passed[r] ? <CheckIcon size={12} aria-hidden="true" /> : <CircleIcon size={12} aria-hidden="true" />}
                {t(`${K}rule.${r}`)}
                <chakra.span srOnly>{passed[r] ? t(`${K}ok`) : t(`${K}missing`)}</chakra.span>
              </chakra.li>
            ))}
          </chakra.ul>
          <Field.ErrorText>{error("next")}</Field.ErrorText>
        </Field.Root>
        <Field.Root required invalid={errors.repeat !== undefined}>
          <Field.Label>{t(`${K}repeat`)}</Field.Label>
          <PasswordInput name="repeat" autoComplete="new-password" value={repeat} onChange={(e) => setRepeat(e.currentTarget.value)} />
          <Field.ErrorText>{error("repeat")}</Field.ErrorText>
        </Field.Root>
        <BusyButton type="submit" colorPalette="brand" size="lg" busyLabel={t(`${K}saving`)}>
          {t(`${K}save`)}
        </BusyButton>
      </SanForm>
    </AuthLayout>
  );
}
