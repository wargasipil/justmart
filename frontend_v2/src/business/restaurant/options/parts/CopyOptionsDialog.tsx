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
import { useCopyOptions } from "../queries";

// The dishes whose options may be copied here: active ITEMs that have some.
const searchDishes = (self: string) => async (query: string) =>
  (await productClient.listProducts({ query, kind: ProductKind.ITEM, limit: 8 })).products.filter((p) => p.active && p.id !== self && p.optionGroups > 0);

// CopyOptionsDialog copies another dish's groups onto this one ("Es Kopi
// Susu" takes Gula and Tambahan from "Kopi Susu Gula Aren"). A group this
// dish already has by name is left alone.
export function CopyOptionsDialog({ to, open, onClose }: { to: Product; open: boolean; onClose(): void }) {
  return <CopyForm key={open ? "open" : "closed"} to={to} open={open} onClose={onClose} />;
}

function CopyForm({ to, open, onClose }: { to: Product; open: boolean; onClose(): void }) {
  const { t } = useTranslation();
  const copy = useCopyOptions();
  const [from, setFrom] = useState<Product | null>(null);
  const [error, setError] = useState<string>();
  const k = (s: string, o: Record<string, unknown> = {}) => t(`pack.restaurant.options.copy.${s}`, o);
  const submit = async () => {
    if (!from) {
      setError(k("pickRequired"));
      return false;
    }
    try {
      const res = await copy.mutateAsync({ fromProductId: from.id, toProductId: to.id });
      notify(k("done", { count: res.copied, name: from.name }), "success");
    } catch (err) {
      setError(serverFieldError(err).message);
      return false;
    }
    onClose();
  };
  return (
    <FormDialog
      open={open}
      onOpenChange={({ open: o }) => !o && onClose()}
      title={k("title")}
      description={k("description", { name: to.name })}
      saveLabel={k("save")}
      cancelLabel={t("common.cancel")}
      failedTitle={t("v2.saveFailed")}
      onSubmit={submit}
    >
      <FieldBox label={k("from")} error={error} required>
        <PickSearch<Product>
          value={from?.id ?? ""}
          chosen={from && <Text>{from.name}</Text>}
          onPick={setFrom}
          search={searchDishes(to.id)}
          itemOf={(p) => ({ id: p.id, label: p.name, hint: p.sku })}
          queryKey={`options-copy-${to.id}`}
          placeholder={k("search")}
          ariaLabel={k("from")}
          empty={k("none")}
          invalid={!!error}
          testId="options-copy-from"
        />
      </FieldBox>
    </FormDialog>
  );
}
