import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { notify } from "../../../core/lib/notify";
import { useTranslation } from "react-i18next";

import { categoryClient, recipeClient } from "../../../core/lib/clients";
import { serverFieldError } from "../../../core/lib/formErrors";
import { activeWarehouseId } from "../../../core/lib/warehouse";

// The Kasir resto's own server reads (card R5). The catalog, stock, today's
// takings and the cart are core's (core/routes/pos); keys start with "pos"
// so a finished sale refreshes them with the rest of the till.

const ALL_LIMIT = 1000;

// useMenuCategories: every active category, in the shop's order (the chips).
export function useMenuCategories() {
  return useQuery({
    queryKey: ["pos", "categories"],
    queryFn: async () => (await categoryClient.listCategories({ limit: ALL_LIMIT })).categories,
    staleTime: 5 * 60_000,
  });
}

// usePortions: how many portions each recipe dish's ingredients still make
// in this warehouse ("Sisa 3"). Refreshed after every sale and every minute.
export function usePortions() {
  return useQuery({
    queryKey: ["pos", "portions", activeWarehouseId()],
    queryFn: async () => new Map((await recipeClient.getPortions({})).items.map((i) => [i.productId, Number(i.portions)])),
    staleTime: 15_000,
    refetchInterval: 60_000,
  });
}

// useSetSoldOut: Habis / Tersedia lagi on a dish, from the Kasir (any till
// role may, like on the menu item's page).
export function useSetSoldOut() {
  const { t } = useTranslation();
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ productId, soldOut }: { productId: string; soldOut: boolean }) => recipeClient.setSoldOut({ productId, soldOut }),
    onSuccess: (_, v) => {
      void qc.invalidateQueries({ queryKey: ["pos", "catalog"] });
      void qc.invalidateQueries({ queryKey: ["products"] });
      void qc.invalidateQueries({ queryKey: ["recipes"] });
      notify(t(v.soldOut ? "pack.restaurant.kasir.markedSoldOut" : "pack.restaurant.kasir.markedAvailable"), "success");
    },
    onError: (err) => notify.failed({ title: t("pack.restaurant.kasir.soldOutFailed"), description: serverFieldError(err).message, error: err }),
  });
}
