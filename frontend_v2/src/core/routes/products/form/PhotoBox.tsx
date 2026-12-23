import { chakra, IconButton, Image } from "@chakra-ui/react";
import { icons } from "@wargasipil/san-ui-kit";
import { notify } from "../../../lib/notify";
import { ImagePlusIcon } from "lucide-react";
import { useRef, useState } from "react";
import { useTranslation } from "react-i18next";

import { ACCEPT_ATTR, checkImageFile } from "../imageRenditions";
import { ProductThumb } from "../parts/ProductThumb";
import { noPhoto, type PhotoState } from "./form";

export interface PhotoBoxProps {
  value: PhotoState;
  onChange(next: PhotoState): void;
  // the saved product's id and imageUpdatedAt (edit page); version 0 = none.
  productId?: string;
  version: number;
  pharmacy: boolean;
}

// PhotoBox is the product's picture in the form (kit example): a dashed
// square to click (or drop a photo on) that opens the file picker, a preview
// once picked, and a button to remove it. The file is uploaded after the
// product saves, as two renditions (original <= 1024 px + 128 px thumb).
export function PhotoBox({ value, onChange, productId, version, pharmacy }: PhotoBoxProps) {
  const { t } = useTranslation();
  const input = useRef<HTMLInputElement>(null);
  const [over, setOver] = useState(false);
  const saved = !!productId && version > 0 && !value.removed;
  const has = !!value.file || saved;

  const pick = (file: File | undefined) => {
    if (!file) return;
    const bad = checkImageFile(file);
    if (bad) {
      notify(t(bad.i18nKey), "error");
      return;
    }
    const reader = new FileReader();
    reader.onload = () => onChange({ file, preview: String(reader.result ?? ""), removed: value.removed || version > 0 });
    reader.readAsDataURL(file);
  };

  const remove = () => onChange(version > 0 ? { ...noPhoto, removed: true } : noPhoto);

  return (
    <chakra.div position="relative" flexShrink={0} boxSize="24">
      <chakra.input
        ref={input}
        type="file"
        accept={ACCEPT_ATTR}
        srOnly
        tabIndex={-1}
        onChange={(e) => {
          pick(e.target.files?.[0]);
          e.target.value = "";
        }}
      />
      <chakra.button
        type="button"
        boxSize="full"
        display="flex"
        alignItems="center"
        justifyContent="center"
        overflow="hidden"
        rounded="lg"
        borderWidth="1px"
        borderStyle={has ? "solid" : "dashed"}
        borderColor={over ? "brand.solid" : "border"}
        bg={over ? "brand.subtle" : "transparent"}
        color="ink.muted"
        cursor="pointer"
        _hover={{ borderColor: "brand.solid" }}
        _focusVisible={{ outline: "2px solid", outlineColor: "brand.focusRing", outlineOffset: "2px" }}
        aria-label={t(has ? "inventory.products.imageChange" : "inventory.products.imageUpload")}
        onClick={() => input.current?.click()}
        onDragOver={(e) => {
          e.preventDefault();
          setOver(true);
        }}
        onDragLeave={() => setOver(false)}
        onDrop={(e) => {
          e.preventDefault();
          setOver(false);
          pick(e.dataTransfer.files[0]);
        }}
      >
        {value.file ? (
          <Image src={value.preview} alt="" boxSize="full" objectFit="cover" />
        ) : saved && productId ? (
          <ProductThumb productId={productId} version={version} pharmacy={pharmacy} size="24" />
        ) : (
          <ImagePlusIcon size={22} />
        )}
      </chakra.button>
      {has && (
        <IconButton
          size="2xs"
          variant="subtle"
          rounded="full"
          position="absolute"
          top="-2"
          right="-2"
          aria-label={t("inventory.products.imageRemove")}
          onClick={remove}
        >
          <icons.close />
        </IconButton>
      )}
    </chakra.div>
  );
}
