/// <reference types="vite/client" />

declare module "virtual:manual-pages" {
  import type { ComponentType } from "react";

  export interface ManualPage {
    slug: string;
    title: string;
    section: string;
    description?: string;
  }
  export interface ManualSection {
    id: string;
    title: string;
  }
  export const variant: "apotek" | "toko";
  export const shopType: "pharmacy" | "retail";
  export const variantLabel: string;
  export const words: Record<string, string>;
  export const sections: ManualSection[];
  export const pages: ManualPage[];
  export const loaders: Record<string, () => Promise<{ default: ComponentType<{ components?: Record<string, unknown> }> }>>;
}

declare module "virtual:manual-search" {
  // MiniSearch.toJSON() of this build's text, as a JSON string.
  const index: string;
  export default index;
}

declare module "*.mdx" {
  import type { ComponentType } from "react";
  const Page: ComponentType<{ components?: Record<string, unknown> }>;
  export default Page;
}
