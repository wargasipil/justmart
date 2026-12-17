import type { ReactNode } from "react";
import { Button } from "@chakra-ui/react";
import { AppShell, EmptyState, icons } from "@wargasipil/san-ui-kit";
import { Compass, Construction, Lock } from "lucide-react";
import { useTranslation } from "react-i18next";
import { useNavigate } from "react-router";

// The three "nothing to show here" pages of the shell. Each is a kit
// EmptyState inside an AppShell.Page: what is going on, and the one way on.

function StatusPage({ icon, title, hint, action }: { icon: ReactNode; title: string; hint: string; action?: ReactNode }) {
  return (
    <AppShell.Page width="detail">
      <EmptyState.Root size="lg" mt={{ base: "8", md: "16" }}>
        <EmptyState.Indicator>{icon}</EmptyState.Indicator>
        <EmptyState.Title>{title}</EmptyState.Title>
        <EmptyState.Description>{hint}</EmptyState.Description>
        {action && <EmptyState.Actions>{action}</EmptyState.Actions>}
      </EmptyState.Root>
    </AppShell.Page>
  );
}

function HomeButton({ label }: { label: string }) {
  const navigate = useNavigate();
  return (
    <Button variant="outline" onClick={() => navigate("/")}>
      <icons.home />
      {label}
    </Button>
  );
}

// NotBuilt stands in for a page a later card moves to the new look.
export function NotBuilt({ title }: { title: string }) {
  const { t } = useTranslation();
  return <StatusPage icon={<Construction />} title={t("v2.notBuilt.title")} hint={t("v2.notBuilt.hint", { page: title })} />;
}

// NoAccess shows when the signed-in role may not open the page (the menu
// already hides it; this covers a typed or old link).
export function NoAccess() {
  const { t } = useTranslation();
  return (
    <StatusPage
      icon={<Lock />}
      title={t("v2.noAccess.title")}
      hint={t("v2.noAccess.hint")}
      action={<HomeButton label={t("v2.noAccess.home")} />}
    />
  );
}

export function NotFound() {
  const { t } = useTranslation();
  return (
    <StatusPage
      icon={<Compass />}
      title={t("v2.notFound.title")}
      hint={t("v2.notFound.hint")}
      action={<HomeButton label={t("v2.noAccess.home")} />}
    />
  );
}

// MissingState is a page's own content when its record is not there or not
// the caller's to see (QueryArea shows it in place of the data): a typed or
// old link, a deleted record, a cashier opening another cashier's sale.
export function MissingState({ kind }: { kind: "notFound" | "noAccess" }) {
  const { t } = useTranslation();
  const k = "v2.missing.";
  return (
    <EmptyState.Root size="lg" mt={{ base: "8", md: "16" }} data-testid={`missing-${kind}`}>
      <EmptyState.Indicator>{kind === "noAccess" ? <Lock /> : <Compass />}</EmptyState.Indicator>
      <EmptyState.Title>{t(`${k}${kind === "noAccess" ? "noAccessTitle" : "notFoundTitle"}`)}</EmptyState.Title>
      <EmptyState.Description>{t(`${k}${kind === "noAccess" ? "noAccessHint" : "notFoundHint"}`)}</EmptyState.Description>
      <EmptyState.Actions>
        <HomeButton label={t(`${k}home`)} />
      </EmptyState.Actions>
    </EmptyState.Root>
  );
}
