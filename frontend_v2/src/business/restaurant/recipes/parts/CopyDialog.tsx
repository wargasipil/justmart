import { Text } from "@chakra-ui/react";
import { FormDialog } from "@wargasipil/san-ui-kit";
import { notify } from "../../../../core/lib/notify";
import { useState } from "react";
import { useTranslation } from "react-i18next";

import { ProductKind, type Product } from "@gen/inventory_iface/v1/product_pb";

import { productClient } from "../../../../core/lib/clients";
import { serverFieldError } from "../../../../core/lib/formErrors";
import { FieldBox } from "../../../../core/routes/productDetail/parts/FieldBox";
import { PickSearch } from "../../../../core/routes/stock/parts/PickSearch";
import { useCopyRecipe } from "../queries";

// The menu items a recipe may be copied to: active ITEMs other than itself
// (the server refuses one that already has a recipe).
const searchItems = (self: string) => async (query: string) =>
  (await productClient.listProducts({ query, kind: ProductKind.ITEM, limit: 8 })).products.filter((p) => p.active && p.id !== self && !p.hasRecipe);

// CopyDialog copies this item's recipe to another menu item without one
// ("Nasi goreng ayam" from "Nasi goreng kampung"), to adjust there.
export function CopyDialog({ from, open, onClose }: { from: Product; open: boolean; onClose(): void }) {
  return <CopyForm key={open ? "open" : "closed"} from={from} open={open} onClose={onClose} />;
}

function CopyForm({ from, open, onClose }: { from: Product; open: boolean; onClose(): void }) {
  const { t } = useTranslation();
  const copy = useCopyRecipe();
  const [to, setTo] = useState<Product | null>(null);
  const [error, setError] = useState<string>();
  const k = (s: string, o: Record<string, unknown> = {}) => t(`pack.restaurant.copy.${s}`, o);
  const submit = async () => {
    if (!to) {
      setError(k("pickRequired"));
      return false;
    }
    try {
      await copy.mutateAsync({ fromProductId: from.id, toProductId: to.id });
    } catch (err) {
      setError(serverFieldError(err).message);
      return false;
    }
    notify(k("done", { name: to.name }), "success");
    onClose();
  };
  return (
    <FormDialog
      open={open}
      onOpenChange={({ open: o }) => !o && onClose()}
      title={k("title")}
      description={k("description", { name: from.name })}
      saveLabel={k("save")}
      cancelLabel={t("common.cancel")}
      failedTitle={t("v2.saveFailed")}
      onSubmit={submit}
    >
      <FieldBox label={k("to")} error={error} required>
        <PickSearch<Product>
          value={to?.id ?? ""}
          chosen={to && <Text>{to.name}</Text>}
          onPick={setTo}
          search={searchItems(from.id)}
          itemOf={(p) => ({ id: p.id, label: p.name, hint: p.sku })}
          queryKey={`recipe-copy-${from.id}`}
          placeholder={k("search")}
          ariaLabel={k("to")}
          empty={k("none")}
          invalid={!!error}
          testId="recipe-copy-to"
        />
      </FieldBox>
    </FormDialog>
  );
}
