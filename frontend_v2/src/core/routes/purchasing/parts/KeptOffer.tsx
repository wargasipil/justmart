import { Button, HStack } from "@chakra-ui/react";
import { FormAlert } from "@wargasipil/san-ui-kit";
import { useTranslation } from "react-i18next";

import type { KeptPo } from "../model/draft";
import { useSupplierNames } from "../queries";
import { K, useLang } from "../words";

// KeptOffer is the notice on top of "Buat PO" when this browser kept an
// unfinished new order for the signed-in user: what it holds (supplier, how
// many products, when it was kept), Lanjutkan (fill the form with it) and
// Buang (forget it).
export function KeptOffer({ kept, onResume, onDiscard }: { kept: KeptPo; onResume(): void; onDiscard(): void }) {
  const { t } = useTranslation();
  const lang = useLang();
  const supplier = useSupplierNames(kept.form.supplierId ? [kept.form.supplierId] : []).data?.get(kept.form.supplierId)?.name;
  const when = new Date(kept.savedAt).toLocaleString(lang === "en" ? "en-GB" : "id-ID", {
    day: "numeric",
    month: "short",
    hour: "2-digit",
    minute: "2-digit",
  });
  const summary = [supplier, t(`${K}kept.items`, { count: kept.form.lines.length }), t(`${K}kept.savedAt`, { when })]
    .filter(Boolean)
    .join(" · ");
  return (
    <FormAlert status="info" title={t(`${K}kept.title`)} mb="4" data-testid="po-kept">
      {summary}
      <HStack gap="2" mt="2" wrap="wrap">
        <Button size="sm" onClick={onResume} data-testid="po-kept-resume">
          {t(`${K}kept.resume`)}
        </Button>
        <Button size="sm" variant="ghost" onClick={onDiscard} data-testid="po-kept-discard">
          {t(`${K}kept.discard`)}
        </Button>
      </HStack>
    </FormAlert>
  );
}
