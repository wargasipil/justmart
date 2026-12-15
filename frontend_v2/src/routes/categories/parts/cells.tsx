import { chakra, Field, Stack, Text } from "@chakra-ui/react";
import { SanIcon } from "@wargasipil/san-ui-kit";
import { FolderIcon, FolderOpenIcon, TagIcon } from "lucide-react";
import type { ReactNode } from "react";
import { useTranslation } from "react-i18next";

import type { Category } from "@gen/inventory_iface/v1/category_pb";

// Copied from the kit example: the category cell and the dialog's field.

export interface CategoryCellProps {
  c: Category;
  // open: the group is shown open (its folder opens too).
  open: boolean;
  // lines are the small muted lines under the name (on phones: the
  // description and the product count).
  lines?: readonly ReactNode[];
}

// CategoryCell leads a category's row and card: a group's folder (open while
// its sub-categories show) and its name in bold, or a sub-category's tag.
export function CategoryCell({ c, open, lines = [] }: CategoryCellProps) {
  const group = c.parentId === "";
  return (
    <chakra.span display="inline-flex" alignItems="center" gap="2" minW="0">
      <SanIcon icon={group ? (open ? FolderOpenIcon : FolderIcon) : TagIcon} size="sm" color="brand.fg" flexShrink={0} />
      <Stack as="span" gap="0" minW="0">
        <chakra.span color="ink" fontWeight={group ? "semibold" : "normal"} truncate>
          {c.name}
        </chakra.span>
        {lines.map((line, i) => (
          <chakra.span key={i} textStyle="xs" color="ink.muted" fontWeight="normal">
            {line}
          </chakra.span>
        ))}
      </Stack>
    </chakra.span>
  );
}

export interface FormFieldProps {
  label: string;
  required?: boolean;
  optional?: boolean;
  hint?: ReactNode;
  error?: string;
  children: ReactNode;
}

// FormField is one field of the category dialog: its label (a star when
// required, "(opsional)" when it may stay empty), the control, a hint and the
// answer of the checks under it.
export function FormField({ label, required, optional, hint, error, children }: FormFieldProps) {
  const { t } = useTranslation();
  return (
    <Field.Root required={required} invalid={error !== undefined}>
      <Field.Label>
        {label}
        {required && <Field.RequiredIndicator />}
        {optional && (
          <Text as="span" color="ink.muted" fontWeight="normal">
            {t("v2.categories.form.optional")}
          </Text>
        )}
      </Field.Label>
      {children}
      {hint && !error && <Field.HelperText>{hint}</Field.HelperText>}
      <Field.ErrorText>{error ?? null}</Field.ErrorText>
    </Field.Root>
  );
}
