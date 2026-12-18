import { keepPreviousData, useMutation, useQuery, useQueryClient } from "@tanstack/react-query";

import { IngredientFilter } from "@gen/inventory_iface/v1/recipe_pb";

import { recipeClient } from "../../../core/lib/clients";

// The recipe engine's server state for the restaurant screens (card R2).
// Everything sits under ["recipes"], and the product reads under core's
// ["products"] root (the menu page reads the product itself from core), so a
// write here refreshes both.

export const PAGE_SIZE = 25;

export const recipeKeys = {
  all: ["recipes"] as const,
  recipe: (id: string) => ["recipes", "recipe", id] as const,
  menuItem: (id: string) => ["recipes", "menuItem", id] as const,
  ingredients: (q: string, f: IngredientFilter, page: number) => ["recipes", "ingredients", q, f, page] as const,
  counts: (q: string) => ["recipes", "ingredientCounts", q] as const,
  ingredient: (id: string) => ["recipes", "ingredient", id] as const,
  uses: (id: string, page: number) => ["recipes", "uses", id, page] as const,
};

export const useRecipe = (productId: string) =>
  useQuery({
    queryKey: recipeKeys.recipe(productId),
    queryFn: async () => (await recipeClient.getRecipe({ productId })).recipe!,
    enabled: !!productId,
  });

export const useMenuItem = (productId: string) =>
  useQuery({
    queryKey: recipeKeys.menuItem(productId),
    queryFn: async () => (await recipeClient.getMenuItem({ productId })).item!,
    enabled: !!productId,
  });

export const useIngredients = (query: string, filter: IngredientFilter, page: number) =>
  useQuery({
    queryKey: recipeKeys.ingredients(query, filter, page),
    queryFn: async () => {
      const r = await recipeClient.listIngredients({ query, filter, limit: PAGE_SIZE, offset: page * PAGE_SIZE });
      return { rows: r.ingredients, total: r.total };
    },
    placeholderData: keepPreviousData,
  });

export const useIngredientCounts = (query: string) =>
  useQuery({
    queryKey: recipeKeys.counts(query),
    queryFn: async () => (await recipeClient.getIngredientCounts({ query })).counts!,
    placeholderData: keepPreviousData,
  });

export const useIngredient = (productId: string) =>
  useQuery({
    queryKey: recipeKeys.ingredient(productId),
    queryFn: async () => (await recipeClient.getIngredient({ productId })).ingredient!,
    enabled: !!productId,
  });

export const useRecipeUses = (componentId: string, page: number) =>
  useQuery({
    queryKey: recipeKeys.uses(componentId, page),
    queryFn: async () => {
      const r = await recipeClient.listRecipeUses({ componentId, limit: PAGE_SIZE, offset: page * PAGE_SIZE });
      return { rows: r.uses, total: r.total };
    },
    enabled: !!componentId,
    placeholderData: keepPreviousData,
  });

// useRecipeWrite runs a recipe write and refreshes the recipe screens and the
// catalog (has_recipe, availability and min_stock ride on the product).
function useRecipeWrite<I, O>(fn: (input: I) => Promise<O>) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: fn,
    meta: { silentError: true },
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: recipeKeys.all });
      void qc.invalidateQueries({ queryKey: ["products"] });
    },
  });
}

export const useAddLine = () =>
  useRecipeWrite((i: { productId: string; componentId: string; qtyBase: bigint }) => recipeClient.addRecipeLine(i));
export const useUpdateLine = () => useRecipeWrite((i: { id: string; qtyBase: bigint }) => recipeClient.updateRecipeLine(i));
export const useRemoveLine = () => useRecipeWrite((id: string) => recipeClient.removeRecipeLine({ id }));
export const useCopyRecipe = () =>
  useRecipeWrite((i: { fromProductId: string; toProductId: string }) => recipeClient.copyRecipe(i));
export const useSetSoldOut = () => useRecipeWrite((i: { productId: string; soldOut: boolean }) => recipeClient.setSoldOut(i));
export const useSetSellWindow = () =>
  useRecipeWrite((i: { productId: string; sellDays: number; sellFrom: string; sellUntil: string }) => recipeClient.setSellWindow(i));
export const useSetMinStock = () => useRecipeWrite((i: { productId: string; minStock: bigint }) => recipeClient.setMinStock(i));
