import { chakra, Image, Link, Stack } from "@chakra-ui/react";
import { PackageIcon } from "lucide-react";
import { Link as RouterLink } from "react-router";

import { useProductThumb } from "../queries";

// ProductThumb is a product's THUMB picture, a placeholder while it has none
// (version 0 = no request). A list-cell version of the old frontend's
// ProductImage.
export function ProductThumb({ id, name, version }: { id: string; name: string; version: bigint }) {
  const q = useProductThumb(id, version);
  if (q.data) {
    return <Image src={q.data} alt={name} boxSize="8" rounded="md" objectFit="contain" flexShrink={0} bg="bg.muted" />;
  }
  return (
    <chakra.span
      aria-hidden
      display="inline-flex"
      alignItems="center"
      justifyContent="center"
      flexShrink={0}
      boxSize="8"
      rounded="md"
      bg="brand.subtle"
      color="brand.fg"
    >
      <PackageIcon size={14} />
    </chakra.span>
  );
}

// ProductNameCell leads a product's row and card: the picture, the name as a
// link to the product's page, and the SKU under it.
export function ProductNameCell({ id, name, sku, version }: { id: string; name: string; sku: string; version: bigint }) {
  return (
    <chakra.span display="flex" alignItems="center" gap="3" minW="0">
      <ProductThumb id={id} name={name} version={version} />
      <Stack as="span" gap="0" minW="0">
        <Link asChild color="ink" fontWeight="medium" truncate onClick={(e) => e.stopPropagation()}>
          <RouterLink to={`/products/${id}`}>{name}</RouterLink>
        </Link>
        <chakra.span textStyle="xs" color="ink.muted" fontFamily="mono">
          {sku}
        </chakra.span>
      </Stack>
    </chakra.span>
  );
}
