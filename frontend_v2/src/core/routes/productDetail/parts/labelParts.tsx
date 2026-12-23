import { Box, SegmentGroup, Stack, Text } from "@chakra-ui/react";
import { useTranslation } from "react-i18next";

import type { LabelDestination } from "../../../lib/labelPrefs";
import type { LabelMode } from "../../../lib/labelSheet";
import { FieldBox } from "./FieldBox";

// Shared parts of the two label dialogs (the product page's Cetak barcode and
// the products list's Cetak label (n)): the code (Barcode | QR) and where the
// labels come out (Printer termal | Kertas A4), plus the one-label preview.

const segmentCss = {
  "& [data-part=indicator]": { bg: "brand.solid", boxShadow: "none" },
  "& [data-part=item][data-state=checked]": { color: "brand.contrast", fontWeight: "semibold" },
};

export function LabelModeField({ value, onChange }: { value: LabelMode; onChange(m: LabelMode): void }) {
  const { t } = useTranslation();
  return (
    <FieldBox label={t("v2.productDetail.label.mode")} hint={value === "qr" ? t("v2.productDetail.label.qrHint") : t("v2.productDetail.label.barcodeHint")}>
      <SegmentGroup.Root
        size="sm"
        value={value}
        onValueChange={(e) => onChange(e.value === "qr" ? "qr" : "barcode")}
        data-testid="label-mode"
        css={segmentCss}
      >
        <SegmentGroup.Indicator />
        <SegmentGroup.Items
          items={[
            { value: "barcode", label: t("v2.productDetail.label.modeBarcode") },
            { value: "qr", label: t("v2.productDetail.label.modeQr") },
          ]}
        />
      </SegmentGroup.Root>
    </FieldBox>
  );
}

export function LabelDestinationField({ value, onChange }: { value: LabelDestination; onChange(d: LabelDestination): void }) {
  const { t } = useTranslation();
  return (
    <FieldBox
      label={t("inventory.products.label.destination")}
      hint={value === "thermal" ? t("inventory.products.label.thermalHint") : t("v2.productDetail.label.sheetHint")}
    >
      <SegmentGroup.Root
        size="sm"
        value={value}
        onValueChange={(e) => onChange(e.value === "sheet" ? "sheet" : "thermal")}
        data-testid="label-destination"
        css={segmentCss}
      >
        <SegmentGroup.Indicator />
        <SegmentGroup.Items
          items={[
            { value: "thermal", label: t("inventory.products.label.thermal") },
            { value: "sheet", label: t("v2.productDetail.label.sheet") },
          ]}
        />
      </SegmentGroup.Root>
    </FieldBox>
  );
}

// LabelPreview: one label as it comes out (name, barcode or QR, price per
// unit), black on white in both themes like the paper. A QR shows the SKU
// under it, as the printer does.
export function LabelPreview({ name, svg, price, qrSku }: { name: string; svg: string; price: string; qrSku?: string }) {
  return (
    <Stack
      align="center"
      gap="1"
      p="3"
      borderWidth="1px"
      borderColor="border"
      borderStyle="dashed"
      rounded="md"
      bg="white"
      color="black"
      data-testid="label-preview"
      data-mode={qrSku ? "qr" : "barcode"}
    >
      <Text fontWeight="semibold" textAlign="center" lineClamp={2}>
        {name}
      </Text>
      {svg && (
        <Box
          maxW={qrSku ? "32" : "full"}
          css={{ "& svg": { maxWidth: "100%", height: "auto", display: "block" } }}
          dangerouslySetInnerHTML={{ __html: svg }}
        />
      )}
      {qrSku && (
        <Text textStyle="xs" fontFamily="mono">
          {qrSku}
        </Text>
      )}
      <Text fontWeight="bold" textStyle="lg">
        {price}
      </Text>
    </Stack>
  );
}
