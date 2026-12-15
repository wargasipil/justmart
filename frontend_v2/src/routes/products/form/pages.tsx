import { Stack } from "@chakra-ui/react";
import { AppShell, SanSkeleton } from "@wargasipil/san-ui-kit";
import { Navigate, useParams } from "react-router";

import { QueryArea } from "../../../app/QueryArea";
import { useAuth } from "../../../lib/auth";
import { canManageProducts } from "../../../lib/roles";
import { useBusinessMode } from "../../../queries/settings";
import { useCategories, useProduct } from "../queries";
import { FormView } from "./FormView";

// /products/new and /products/:id/edit. The list is open to every role, but
// these pages write the catalog: the till is sent back to where it came from.

function FormSkeleton() {
  return (
    <AppShell.Page width="detail">
      <Stack gap="4">
        <SanSkeleton shape="line" w="40%" h="8" />
        <SanSkeleton shape="block" h="48" />
        <SanSkeleton shape="block" h="40" />
      </Stack>
    </AppShell.Page>
  );
}

export function NewProductPage() {
  const { user } = useAuth();
  const { isPharmacy } = useBusinessMode();
  const categories = useCategories();
  if (!canManageProducts(user?.role)) return <Navigate to="/products" replace />;
  return (
    <QueryArea query={categories} skeleton={<FormSkeleton />}>
      {(list) => <FormView categories={list} pharmacy={isPharmacy} />}
    </QueryArea>
  );
}

export function EditProductPage() {
  const { id = "" } = useParams();
  const { user } = useAuth();
  const { isPharmacy } = useBusinessMode();
  const categories = useCategories();
  const product = useProduct(id);
  if (!canManageProducts(user?.role)) return <Navigate to={`/products/${id}`} replace />;
  return (
    <QueryArea query={categories} skeleton={<FormSkeleton />}>
      {(list) => (
        <QueryArea query={product} skeleton={<FormSkeleton />}>
          {(p) => <FormView key={p.id} editing={p} categories={list} pharmacy={isPharmacy} />}
        </QueryArea>
      )}
    </QueryArea>
  );
}
