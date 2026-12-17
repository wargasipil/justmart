import { useEffect } from "react";
import { notify } from "@wargasipil/san-ui-kit";
import { useTranslation } from "react-i18next";
import { useNavigate } from "react-router";

import { Role } from "@gen/auth_iface/v1/policy_pb";

import { useAuth } from "../lib/auth";
import { typeOfCode, usePack } from "../pack/active";
import { SEEN_TYPE_KEY, typeChange } from "../pack/typeChange";
import { useAppTitle, useBranding } from "../queries/settings";

// DocumentTitle keeps the browser tab's title and icon on the shop's brand:
// the pack's icon (the store mark in retail, the pill in a pharmacy). Renders
// nothing.
export function DocumentTitle() {
  const title = useAppTitle();
  const { brand } = usePack();
  useEffect(() => {
    document.title = title;
  }, [title]);
  useEffect(() => {
    const link = document.querySelector<HTMLLinkElement>('link[rel="icon"]');
    if (link) link.href = brand.favicon;
  }, [brand.favicon]);
  return null;
}

// PackGuard reloads the page when the server now runs another business type
// than the pack this page loaded (the owner edited config.yaml and restarted
// while a tab stayed open): the other pack's code is not in this page. It
// also tells the owner once, after a change, that the app's name may need a
// new one. Renders nothing.
export function PackGuard() {
  const pack = usePack();
  const { businessType, fetched } = useBranding();
  const { user } = useAuth();
  const { t } = useTranslation();
  const navigate = useNavigate();
  const serverType = typeOfCode(businessType);

  useEffect(() => {
    if (fetched && serverType !== pack.type) window.location.reload();
  }, [fetched, serverType, pack.type]);

  const owner = user?.role === Role.OWNER;
  useEffect(() => {
    if (!owner) return;
    let seen: string | null = null;
    try {
      seen = localStorage.getItem(SEEN_TYPE_KEY);
      localStorage.setItem(SEEN_TYPE_KEY, pack.type);
    } catch {
      return; // private mode: no memory, no notice
    }
    const change = typeChange(seen, pack.type);
    if (!change) return;
    notify(
      t("v2.pack.changedTitle", { to: t(`v2.pack.types.${change.to}`) }),
      "info",
      t("v2.pack.changedText", { from: t(`v2.pack.types.${change.from}`) }),
      { label: t("v2.pack.rename"), onClick: () => navigate("/settings?section=general") },
    );
  }, [owner, pack.type, t, navigate]);
  return null;
}
