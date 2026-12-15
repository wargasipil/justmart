import type { Category } from "@gen/inventory_iface/v1/category_pb";

import type { FormErrors } from "./checks";
import type { ProductForm } from "./form";

// SectionProps are what every section of the page gets: the whole form, a
// way to change it, the checks' answers, and the page's context.
export interface SectionProps {
  form: ProductForm;
  onChange(next: ProductForm): void;
  errors: FormErrors;
  categories: readonly Category[];
  pharmacy: boolean;
  // the edited product's reference cost per base unit (0 on a new one).
  cost: number;
}
