import { keepPreviousData, useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import type { MessageInitShape } from "@bufbuild/protobuf";

import type { CreateCustomerRequestSchema, UpdateCustomerRequestSchema } from "@gen/customer_iface/v1/customer_pb";

import { customerClient, prescriptionClient } from "../../lib/clients";
import { PAGE_SIZE } from "../suppliers/format";

// The customer screens' server state; every key starts with "customers".

export interface ListOpts {
  includeInactive: boolean;
  query: string;
  page: number;
}

export const customerKeys = {
  all: ["customers"] as const,
  list: (o: ListOpts) => ["customers", "list", o] as const,
  one: (id: string) => ["customers", "one", id] as const,
  rx: (id: string, page: number) => ["customers", "rx", id, page] as const,
  rxActive: (id: string) => ["customers", "rxActive", id] as const,
};

export function useCustomerList(o: ListOpts) {
  return useQuery({
    queryKey: customerKeys.list(o),
    queryFn: async () => {
      const res = await customerClient.listCustomers({
        includeInactive: o.includeInactive,
        query: o.query,
        limit: PAGE_SIZE,
        offset: o.page * PAGE_SIZE,
      });
      return { rows: res.customers, total: res.total };
    },
    placeholderData: keepPreviousData,
  });
}

export function useCustomer(id: string) {
  return useQuery({
    queryKey: customerKeys.one(id),
    queryFn: async () => {
      const res = await customerClient.getCustomer({ id });
      if (!res.customer) throw new Error("customer not found");
      return res.customer;
    },
    enabled: !!id,
  });
}

// The customer's prescriptions (resep), newest first by the server, paged.
// Pharmacy mode only (the caller passes enabled).
export function useCustomerPrescriptions(customerId: string, page: number, enabled: boolean) {
  return useQuery({
    queryKey: customerKeys.rx(customerId, page),
    queryFn: async () => {
      const res = await prescriptionClient.listPrescriptions({ customerId, limit: PAGE_SIZE, offset: page * PAGE_SIZE });
      return { rows: res.prescriptions, total: res.total };
    },
    placeholderData: keepPreviousData,
    enabled: enabled && !!customerId,
  });
}

// How many of them are still ACTIVE: one row asked, the total read.
export function useActivePrescriptionCount(customerId: string, enabled: boolean) {
  return useQuery({
    queryKey: customerKeys.rxActive(customerId),
    queryFn: async () => (await prescriptionClient.listPrescriptions({ customerId, status: "ACTIVE", limit: 1 })).total,
    enabled: enabled && !!customerId,
  });
}

function useInvalidate() {
  const qc = useQueryClient();
  return () => qc.invalidateQueries({ queryKey: customerKeys.all });
}

// Create (every role) and update (OWNER + PHARMACIST): the dialog shows the
// failure, so no global toast.
export function useCreateCustomer() {
  const invalidate = useInvalidate();
  return useMutation({
    mutationFn: async (req: MessageInitShape<typeof CreateCustomerRequestSchema>) => (await customerClient.createCustomer(req)).customer!,
    onSuccess: () => invalidate(),
    meta: { silentError: true },
  });
}

export function useUpdateCustomer() {
  const invalidate = useInvalidate();
  return useMutation({
    mutationFn: async (req: MessageInitShape<typeof UpdateCustomerRequestSchema>) => (await customerClient.updateCustomer(req)).customer!,
    onSuccess: () => invalidate(),
    meta: { silentError: true },
  });
}

// Archive (OWNER + PHARMACIST). There is no unarchive RPC for customers.
export function useArchiveCustomer() {
  const invalidate = useInvalidate();
  return useMutation({
    mutationFn: (id: string) => customerClient.archiveCustomer({ id }),
    onSuccess: () => invalidate(),
  });
}
