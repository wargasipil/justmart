import { Checkbox, chakra, Stack } from "@chakra-ui/react";
import { FormDialog, SearchInput } from "@wargasipil/san-ui-kit";
import { notify } from "../../../lib/notify";
import { CheckIcon } from "lucide-react";
import { useEffect, useState } from "react";
import { useTranslation } from "react-i18next";

import type { Warehouse } from "@gen/warehouse_iface/v1/warehouse_pb";

import { errorCode } from "../../../lib/errors";
import { serverFieldError } from "../../../lib/formErrors";
import { useGrantAccess, useUserSearch } from "../queries";

export interface GrantDialogProps {
  open: boolean;
  onOpenChange(details: { open: boolean }): void;
  w: Warehouse;
  // has are the user ids that already have access.
  has: readonly string[];
}

const k = "v2.warehouses.users.";

// GrantDialog gives someone access to this warehouse (GrantWarehouseAccess):
// search people by name or email, pick one, optionally make it their default.
export function GrantDialog({ open, onOpenChange, w, has }: GrantDialogProps) {
  const { t } = useTranslation();
  const grant = useGrantAccess();
  const [text, setText] = useState("");
  const [query, setQuery] = useState("");
  const [picked, setPicked] = useState<{ id: string; name: string } | null>(null);
  const [isDefault, setIsDefault] = useState(false);
  const [error, setError] = useState<string | undefined>();
  useEffect(() => {
    const h = setTimeout(() => setQuery(text), 200);
    return () => clearTimeout(h);
  }, [text]);
  const users = useUserSearch(query).data ?? [];

  return (
    <FormDialog
      key={open ? "open" : "closed"}
      open={open}
      onOpenChange={(d) => {
        if (!d.open) {
          setPicked(null);
          setText("");
          setIsDefault(false);
          setError(undefined);
        }
        onOpenChange(d);
      }}
      title={t(`${k}grantTitle`, { name: w.name })}
      saveLabel={t(`${k}grantSave`)}
      cancelLabel={t("common.cancel")}
      onSubmit={async () => {
        if (!picked) {
          setError(t(`${k}grantPick`));
          return false;
        }
        await grant.mutateAsync({ userId: picked.id, warehouseId: w.id, isDefault });
        notify(t(`${k}granted`, { user: picked.name, name: w.name }), "success");
      }}
      onError={(err) =>
        notify.failed({ title: t("v2.saveFailed"), description: serverFieldError(err).message, code: errorCode(err), error: err })
      }
    >
      <SearchInput
        w="full"
        value={text}
        onValueChange={({ value }) => setText(value)}
        placeholder={t(`${k}grantSearch`)}
        aria-label={t(`${k}grantSearch`)}
      />
      <chakra.ul listStyleType="none" m="0" p="1" borderWidth="1px" borderColor="border" rounded="md" maxH="64" overflowY="auto">
        {users.length === 0 && (
          <chakra.li px="2" py="1.5" textStyle="sm" color="ink.muted">
            {t(`${k}grantNoMatch`)}
          </chakra.li>
        )}
        {users.map((u) => {
          const already = has.includes(u.id);
          const on = picked?.id === u.id;
          return (
            <chakra.li key={u.id}>
              <chakra.button
                type="button"
                display="flex"
                w="full"
                alignItems="center"
                justifyContent="space-between"
                gap="3"
                px="2"
                py="1.5"
                rounded="sm"
                textAlign="start"
                bg={on ? "brand.subtle" : undefined}
                _hover={{ bg: already ? undefined : "bg.muted" }}
                disabled={already}
                opacity={already ? 0.6 : 1}
                aria-pressed={on}
                onClick={() => {
                  setPicked({ id: u.id, name: u.name || u.email });
                  setError(undefined);
                }}
              >
                <Stack gap="0" minW="0">
                  <chakra.span textStyle="sm" color="ink" truncate>
                    {u.name || u.email}
                  </chakra.span>
                  <chakra.span textStyle="xs" color="ink.muted" truncate>
                    {already ? `${u.email} · ${t(`${k}grantHas`)}` : u.email}
                  </chakra.span>
                </Stack>
                {on && <CheckIcon size={16} />}
              </chakra.button>
            </chakra.li>
          );
        })}
      </chakra.ul>
      {error && (
        <chakra.p m="0" textStyle="sm" color="red.fg">
          {error}
        </chakra.p>
      )}
      <Checkbox.Root colorPalette="brand" checked={isDefault} onCheckedChange={(e) => setIsDefault(e.checked === true)}>
        <Checkbox.HiddenInput />
        <Checkbox.Control />
        <Checkbox.Label>{t(`${k}grantDefault`)}</Checkbox.Label>
      </Checkbox.Root>
    </FormDialog>
  );
}
