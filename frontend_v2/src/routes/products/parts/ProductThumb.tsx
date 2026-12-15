import { chakra, Image } from "@chakra-ui/react";
import { Package, Pill } from "lucide-react";

import { useProductThumb } from "../queries";

export interface ProductThumbProps {
  productId: string;
  // the product's imageUpdatedAt: 0 = no picture (no request at all).
  version: number;
  pharmacy: boolean;
  size?: "8" | "10" | "24";
}

// ProductThumb is a product's picture in a row or card: the THUMB rendition
// (never the original), or the kit's placeholder square until it has one.
export function ProductThumb({ productId, version, pharmacy, size = "8" }: ProductThumbProps) {
  const thumb = useProductThumb(productId, version);
  if (thumb.data) {
    return <Image src={thumb.data} alt="" boxSize={size} rounded="md" objectFit="cover" flexShrink={0} />;
  }
  const Icon = pharmacy ? Pill : Package;
  return (
    <chakra.span
      aria-hidden
      display="inline-flex"
      alignItems="center"
      justifyContent="center"
      flexShrink={0}
      boxSize={size}
      rounded="md"
      bg="brand.subtle"
      color="brand.fg"
    >
      <Icon size={size === "24" ? 22 : 14} />
    </chakra.span>
  );
}
