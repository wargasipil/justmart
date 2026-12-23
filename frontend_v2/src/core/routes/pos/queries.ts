import { useQuery } from "@tanstack/react-query";

import { ProductKind } from "@gen/inventory_iface/v1/product_pb";

import { activeWarehouseId } from "../../lib/warehouse";
import { CATALOG_LIMIT } from "./model/cart";
import { connectorClient, customerClient, prescriptionClient, productClient, saleClient, settingsClient, stockClient } from "../../lib/clients";

// The cashier's server reads; keys start with "pos" and carry the active
// warehouse, so a switch reads that warehouse's stock without a reload.

const ALL_LIMIT = 1000;

// useCatalog: the active products with their units and bulk ladders, loaded
// once (search, scan and stock checks run on the device, as in the old
// cashier: a till must answer a scan instantly). Up to CATALOG_LIMIT: a shop
// with more gets the rest through findProducts (useCatalogLookup).
export function useCatalog() {
  return useQuery({
    queryKey: ["pos", "catalog"],
    // Only what the till sells: an ingredient (bahan baku) is never listed.
    queryFn: async () => (await productClient.listProducts({ limit: CATALOG_LIMIT, kind: ProductKind.ITEM })).products,
    staleTime: 60_000,
  });
}

// findProducts asks the server for the active products the till sells whose
// name or SKU holds query, an exact SKU first (ListProducts orders it so):
// the same rows, units and ladders as the loaded catalog.
export async function findProducts(query: string, limit = 40) {
  return (await productClient.listProducts({ query, limit, kind: ProductKind.ITEM })).products;
}

// useStockLevels: per-lot stock in the active warehouse.
export function useStockLevels() {
  return useQuery({
    queryKey: ["pos", "stock", activeWarehouseId()],
    queryFn: async () => (await stockClient.getStockLevels({})).levels,
    staleTime: 15_000,
  });
}

// useToday: today's takings for the bar (a cashier sees their own).
export function useToday(cashierId: string, enabled: boolean) {
  return useQuery({
    queryKey: ["pos", "today", cashierId],
    queryFn: () => saleClient.getTodaySnapshot({ cashierUserId: cashierId }),
    enabled,
    refetchInterval: 60_000,
  });
}

// useConnectors: the print connectors and their printers (polled, like the
// old cashier, so a printer plugged in mid-shift appears).
export function useConnectors() {
  return useQuery({
    queryKey: ["pos", "connectors"],
    queryFn: async () => (await connectorClient.listConnectors({})).connectors,
    refetchInterval: 5_000,
  });
}

export function useSaleCustomer(id: string) {
  return useQuery({
    queryKey: ["pos", "customer", id],
    queryFn: async () => (await customerClient.getCustomer({ id })).customer ?? null,
    enabled: !!id,
    staleTime: 60_000,
  });
}

export async function searchCustomers(query: string) {
  return (await customerClient.searchCustomers({ query, limit: 8 })).customers;
}

// useActiveRx: the active prescriptions to attach (the customer's own when
// the sale has a customer), newest first.
export function useActiveRx(customerId: string, query: string, enabled: boolean) {
  return useQuery({
    queryKey: ["pos", "rx", customerId, query],
    queryFn: async () => (await prescriptionClient.listPrescriptions({ status: "ACTIVE", customerId, query, limit: 20 })).prescriptions,
    enabled,
  });
}

export function useRxOf(id: string) {
  return useQuery({
    queryKey: ["pos", "rxOne", id],
    queryFn: async () => (await prescriptionClient.getPrescription({ id })).prescription ?? null,
    enabled: !!id,
  });
}

// useCheckoutSettings: the shop's service charge and counter flow (Bayar dulu
// / Bayar nanti). Only a pack with open orders asks (the restaurant's own
// RPC: the server refuses it elsewhere).
export function useCheckoutSettings(enabled: boolean) {
  return useQuery({
    queryKey: ["pos", "checkout"],
    queryFn: async () => (await settingsClient.getCheckoutSettings({})).settings,
    enabled,
    staleTime: 60_000,
  });
}

// useOpenOrders: the warehouse's orders sent to the kitchen and not paid
// yet ("Belum bayar"), the one waiting longest first.
export function useOpenOrders(enabled: boolean) {
  return useQuery({
    queryKey: ["pos", "open", activeWarehouseId()],
    queryFn: async () => {
      const res = await saleClient.listOpenOrders({ limit: ALL_LIMIT });
      return { rows: res.orders, total: res.total };
    },
    enabled,
    refetchInterval: 30_000,
  });
}
