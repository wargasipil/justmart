import { Box, Image } from "@chakra-ui/react";
import { PackageIcon } from "lucide-react";

import { ProductImageVariant } from "@gen/inventory_iface/v1/product_pb";

import { useProductImage } from "../queries";

interface ProductPictureProps {
  productId: string;
  name: string;
  // imageUpdatedAt: 0 = no picture, no request.
  version: number;
  // the ORIGINAL rendition: only the picture tab's deliberate full-size view.
  full?: boolean;
  size?: string;
}

// ProductPicture is a product's photo with a box placeholder (old
// components/ProductImage.tsx). The header reads the THUMB rendition; only the
// Photo tab reads the original.
export function ProductPicture({ productId, name, version, full = false, size = "100%" }: ProductPictureProps) {
  const q = useProductImage(productId, version, full ? ProductImageVariant.ORIGINAL : ProductImageVariant.THUMB);
  const src = q.data ?? "";
  return (
    <Box
      w={size}
      h={size}
      display="flex"
      alignItems="center"
      justifyContent="center"
      overflow="hidden"
      color="ink.muted"
      flexShrink={0}
    >
      {src ? <Image src={src} alt={name} w="100%" h="100%" objectFit="contain" /> : <PackageIcon />}
    </Box>
  );
}
