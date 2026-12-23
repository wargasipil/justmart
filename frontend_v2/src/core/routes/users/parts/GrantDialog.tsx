import { Button, chakra, CloseButton, Dialog, HStack, Portal, Stack } from "@chakra-ui/react";
import { SanSkeleton, SearchInput } from "@wargasipil/san-ui-kit";
import { notify } from "../../../lib/notify";
import { useEffect, useState } from "react";
import { useTranslation } from "react-i18next";

import type { User } from "@gen/user_iface/v1/users_pb";

import { useGrantWarehouse, useWarehouseSearch } from "../queries";
import { nameOf } from "../words";

// GrantDialog gives the person access to one more warehouse: a server search
// over the shop's warehouses (ListWarehouses, 20 at a time), each with
// "Beri akses"; ones they already have say so.
export function GrantDialog({
  open,
  onClose,
  user,
  granted,
}: {
  open: boolean;
  onClose(): void;
  user: User;
  granted: ReadonlySet<string>;
}) {
  const { t } = useTranslation();
  const [text, setText] = useState("");
  const [query, setQuery] = useState("");
  const search = useWarehouseSearch(query, open);
  const grant = useGrantWarehouse();

  // a short pause after typing, so each key is not a request
  useEffect(() => {
    const id = setTimeout(() => setQuery(text.trim()), 300);
    return () => clearTimeout(id);
  }, [text]);

  const give = async (warehouseId: string, label: string) => {
    // a failure is toasted by the query client
    if (!(await grant.mutateAsync({ userId: user.id, warehouseId }).catch(() => null))) return;
    notify(t("v2.users.wh.granted", { warehouse: label, name: nameOf(user) }), "success");
  };

  return (
    <Dialog.Root
      open={open}
      onOpenChange={(d) => {
        if (!d.open) {
          setText("");
          onClose();
        }
      }}
      placement="center"
      size="md"
    >
      <Portal>
        <Dialog.Backdrop />
        <Dialog.Positioner>
          <Dialog.Content>
            <Dialog.Header>
              <Dialog.Title>{t("v2.users.wh.grantTitle", { name: nameOf(user) })}</Dialog.Title>
            </Dialog.Header>
            <Dialog.CloseTrigger asChild>
              <CloseButton size="sm" />
            </Dialog.CloseTrigger>
            <Dialog.Body>
              <Stack gap="3">
                <SearchInput value={text} onValueChange={(d) => setText(d.value)} placeholder={t("warehouses.searchPlaceholder")} />
                {search.isPending ? (
                  <SanSkeleton shape="line" lines={3} />
                ) : (search.data ?? []).length === 0 ? (
                  <chakra.p color="ink.muted">{t("common.noResults")}</chakra.p>
                ) : (
                  <Stack as="ul" gap="0" listStyleType="none" m="0" p="0">
                    {(search.data ?? []).map((w) => {
                      const has = granted.has(w.id);
                      return (
                        <HStack as="li" key={w.id} justify="space-between" py="2" borderTopWidth="1px" borderColor="border">
                          <Stack gap="0" minW="0">
                            <chakra.span color="ink" fontWeight="medium" truncate>
                              {w.name}
                            </chakra.span>
                            <chakra.span textStyle="xs" color="ink.muted">
                              {w.code}
                            </chakra.span>
                          </Stack>
                          <Button
                            size="sm"
                            variant="outline"
                            disabled={has || !w.active}
                            loading={grant.isPending && grant.variables?.warehouseId === w.id}
                            onClick={() => void give(w.id, w.name)}
                          >
                            {has ? t("v2.users.wh.has") : t("v2.users.wh.give")}
                          </Button>
                        </HStack>
                      );
                    })}
                  </Stack>
                )}
              </Stack>
            </Dialog.Body>
            <Dialog.Footer>
              <Button variant="ghost" onClick={onClose}>
                {t("common.close")}
              </Button>
            </Dialog.Footer>
          </Dialog.Content>
        </Dialog.Positioner>
      </Portal>
    </Dialog.Root>
  );
}
