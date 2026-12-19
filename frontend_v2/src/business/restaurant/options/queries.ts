import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";

import { modifierClient } from "../../../core/lib/clients";

// Menu options' server state (card R6). Everything sits under ["options"];
// a write also refreshes core's ["products"] (option_groups rides on the
// product, so the Kasir knows which dish opens the dialog).

export const optionKeys = {
  all: ["options"] as const,
  of: (productId: string) => ["options", "of", productId] as const,
  chips: (productId: string) => ["options", "chips", productId] as const,
};

export const useOptions = (productId: string, enabled = true) =>
  useQuery({
    queryKey: optionKeys.of(productId),
    queryFn: async () => (await modifierClient.getOptions({ productId })).options!,
    enabled: enabled && !!productId,
  });

export const useNoteChips = (productId: string, enabled = true) =>
  useQuery({
    queryKey: optionKeys.chips(productId),
    queryFn: async () => (await modifierClient.listNoteChips({ productId })).notes,
    enabled: enabled && !!productId,
    staleTime: 60_000,
  });

function useOptionWrite<I, O>(fn: (input: I) => Promise<O>) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: fn,
    meta: { silentError: true },
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: optionKeys.all });
      void qc.invalidateQueries({ queryKey: ["products"] });
    },
  });
}

export const useCreateGroup = () =>
  useOptionWrite((i: { productId: string; name: string; required: boolean; maxSelect: number }) => modifierClient.createOptionGroup(i));
export const useUpdateGroup = () =>
  useOptionWrite((i: { id: string; name: string; required: boolean; maxSelect: number }) => modifierClient.updateOptionGroup(i));
export const useDeleteGroup = () => useOptionWrite((id: string) => modifierClient.deleteOptionGroup({ id }));
export const useMoveGroup = () => useOptionWrite((i: { id: string; up: boolean }) => modifierClient.moveOptionGroup(i));
export const useCreateOption = () =>
  useOptionWrite((i: { groupId: string; name: string; priceDelta: bigint; isDefault: boolean }) => modifierClient.createOption(i));
export const useUpdateOption = () =>
  useOptionWrite((i: { id: string; name: string; priceDelta: bigint; isDefault: boolean }) => modifierClient.updateOption(i));
export const useDeleteOption = () => useOptionWrite((id: string) => modifierClient.deleteOption({ id }));
export const useSetOptionSoldOut = () => useOptionWrite((i: { id: string; soldOut: boolean }) => modifierClient.setOptionSoldOut(i));
export const useAddOptionIngredient = () =>
  useOptionWrite((i: { optionId: string; componentId: string; qtyBase: bigint }) => modifierClient.addOptionIngredient(i));
export const useRemoveOptionIngredient = () => useOptionWrite((id: string) => modifierClient.removeOptionIngredient({ id }));
export const useCopyOptions = () =>
  useOptionWrite((i: { fromProductId: string; toProductId: string }) => modifierClient.copyOptions(i));
