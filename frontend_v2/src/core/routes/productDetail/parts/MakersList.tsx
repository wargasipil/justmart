import { Button, HStack, IconButton, Link as ChakraLink, Stack, Text } from "@chakra-ui/react";
import { confirm, icons, StatusBadge } from "@wargasipil/san-ui-kit";
import { notify } from "../../../lib/notify";
import { StarIcon } from "lucide-react";
import { useState } from "react";
import { useTranslation } from "react-i18next";
import { Link } from "react-router";

import type { Product } from "@gen/inventory_iface/v1/product_pb";

import { useSetManufacturers } from "../mutations";
import { useManufacturerRefs } from "../queries";
import { AddMakerDialog } from "./AddMakerDialog";

// MakersList is the product's APPROVED SOURCES (old ProductManufacturersPanel):
// every pabrik it may be bought from, one of them the usual one. Intent, not
// history: which factory a delivery came from is on its batch. Every edit
// sends the whole set. Managers only (the tab is left out for other roles).
export function MakersList({ product: p }: { product: Product }) {
  const { t } = useTranslation();
  const set = useSetManufacturers();
  const [adding, setAdding] = useState(false);
  const ids = p.manufacturerIds;
  const refs = useManufacturerRefs(ids);
  const nameOf = (id: string) => {
    const m = refs.get(id);
    return m ? `${m.code} · ${m.name}` : "—";
  };

  const save = (next: string[], primary: string) =>
    set.mutateAsync({ productId: p.id, manufacturerIds: next, primaryManufacturerId: primary });

  const add = async (id: string) => {
    if (ids.includes(id)) return;
    // a first source becomes the usual one; later ones never displace it.
    await save([...ids, id], p.manufacturerId || id);
    notify(t("v2.productDetail.makers.added"), "success");
  };

  const remove = (id: string) =>
    confirm({
      title: t("v2.productDetail.makers.removeTitle"),
      description: t("v2.productDetail.makers.removeBody", { name: nameOf(id) }),
      confirmLabel: t("common.delete"),
      destructive: true,
      onConfirm: async () => {
        await save(
          ids.filter((x) => x !== id),
          p.manufacturerId === id ? "" : p.manufacturerId,
        );
      },
    });

  return (
    <Stack gap="3">
      <HStack justify="space-between" gap="4" align="start">
        <Text textStyle="sm" color="ink.muted">
          {t("inventory.products.manufacturersDescription")}
        </Text>
        <Button size="sm" variant="subtle" colorPalette="brand" flexShrink={0} onClick={() => setAdding(true)}>
          <icons.add />
          {t("inventory.products.addManufacturer")}
        </Button>
      </HStack>
      {ids.length === 0 && (
        <Text textStyle="sm" color="ink.muted">
          {t("inventory.products.noManufacturers")}
        </Text>
      )}
      <Stack gap="2" as="ul" listStyleType="none">
        {ids.map((id) => (
          <HStack as="li" key={id} justify="space-between" gap="2" borderBottomWidth="1px" py="2">
            <HStack gap="2" minW="0">
              <ChakraLink asChild color="brand.fg" truncate>
                <Link to={`/inventory/manufacturers/${id}`}>{nameOf(id)}</Link>
              </ChakraLink>
              {id === p.manufacturerId && (
                <StatusBadge status="info" size="sm" label={t("inventory.products.primaryManufacturer")} />
              )}
            </HStack>
            <HStack gap="1">
              {id !== p.manufacturerId && (
                <IconButton
                  size="xs"
                  variant="ghost"
                  aria-label={t("inventory.products.makePrimaryManufacturer")}
                  disabled={set.isPending}
                  onClick={() => void save(ids, id)}
                >
                  <StarIcon />
                </IconButton>
              )}
              <IconButton
                size="xs"
                variant="ghost"
                colorPalette="red"
                aria-label={t("common.delete")}
                disabled={set.isPending}
                onClick={() => void remove(id)}
              >
                <icons.delete />
              </IconButton>
            </HStack>
          </HStack>
        ))}
      </Stack>
      <AddMakerDialog open={adding} exclude={ids} onClose={() => setAdding(false)} onPick={add} />
    </Stack>
  );
}
