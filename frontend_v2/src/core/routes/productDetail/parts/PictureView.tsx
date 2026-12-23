import { Button, FileUpload, HStack, Stack, Text } from "@chakra-ui/react";
import { confirm, icons } from "@wargasipil/san-ui-kit";
import { notify } from "../../../lib/notify";
import { useTranslation } from "react-i18next";

import type { Product } from "@gen/inventory_iface/v1/product_pb";

import { describeError, errorCode } from "../../../lib/errors";
import { ACCEPT_ATTR, ImageRenditionError } from "../imageRenditions";
import { useDeleteImage, useUploadImage } from "../mutations";
import { ProductPicture } from "./ProductPicture";

// PictureView is the Photo tab: the full-size picture (the ORIGINAL
// rendition, the one deliberate full-size view) and, for managers, Change /
// Remove (old ProductImagePicker; both RPCs are OWNER + PHARMACIST).
export function PictureView({ product: p, canManage }: { product: Product; canManage: boolean }) {
  const { t } = useTranslation();
  const upload = useUploadImage();
  const remove = useDeleteImage();
  const has = p.imageUpdatedAt > 0n;

  const onFile = async (file: File | undefined) => {
    if (!file) return;
    try {
      await upload.mutateAsync({ productId: p.id, file });
      notify(t("inventory.products.imageUpdated"), "success");
    } catch (err) {
      const description = err instanceof ImageRenditionError ? t(err.i18nKey) : describeError(err);
      notify.failed({ title: t("v2.saveFailed"), description, code: errorCode(err), error: err });
    }
  };

  return (
    <Stack gap="4" align="start">
      {has ? (
        <ProductPicture productId={p.id} name={p.name} version={Number(p.imageUpdatedAt)} full size="64" />
      ) : (
        <Text textStyle="sm" color="ink.muted">
          {t("v2.productDetail.picture.none")}
        </Text>
      )}
      {canManage && (
        <>
          <HStack gap="2">
            <FileUpload.Root accept={ACCEPT_ATTR} maxFiles={1} onFileAccept={(d) => void onFile(d.files[0])}>
              <FileUpload.HiddenInput />
              <FileUpload.Trigger asChild>
                <Button size="sm" variant="subtle" colorPalette="brand" loading={upload.isPending}>
                  <icons.upload />
                  {has ? t("inventory.products.imageChange") : t("inventory.products.imageUpload")}
                </Button>
              </FileUpload.Trigger>
            </FileUpload.Root>
            {has && (
              <Button
                size="sm"
                variant="ghost"
                colorPalette="red"
                onClick={async () => {
                  const ok = await confirm({
                    title: t("inventory.products.imageRemove"),
                    description: t("inventory.products.imageRemoveConfirm"),
                    confirmLabel: t("common.delete"),
                    destructive: true,
                    onConfirm: async () => {
                      await remove.mutateAsync(p.id);
                    },
                  });
                  if (ok) notify(t("v2.productDetail.picture.removed"), "success");
                }}
              >
                <icons.delete />
                {t("inventory.products.imageRemove")}
              </Button>
            )}
          </HStack>
          <Text textStyle="xs" color="ink.muted">
            {t("inventory.products.imageHelp")}
          </Text>
        </>
      )}
    </Stack>
  );
}
