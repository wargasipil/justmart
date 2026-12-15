import type { MessageInitShape } from "@bufbuild/protobuf";
import { keepPreviousData, useMutation, useQuery } from "@tanstack/react-query";

import type {
  CreateFixedAssetRequestSchema,
  DisposeFixedAssetRequestSchema,
  UpdateFixedAssetRequestSchema,
} from "@gen/finance_iface/v1/finance_pb";

import { financeClient } from "../../lib/clients";
import { useInvalidateReports } from "../reports/queries";

export const PAGE_SIZE = 25;

export interface AssetListOpts {
  page: number;
  query: string;
  includeDisposed: boolean;
}

// The Aset tetap register's server state. Its key starts with "money", so
// any money write refreshes it too; its own writes refresh the money pages
// (a purchase or disposal moves money) and every statement.
export const assetKeys = {
  list: (o: AssetListOpts) => ["money", "fixedAssets", o] as const,
};

// useFixedAssets: one server page (purchase date, newest first) with the
// totals of the same filter over every page.
export function useFixedAssets(o: AssetListOpts) {
  return useQuery({
    queryKey: assetKeys.list(o),
    queryFn: () =>
      financeClient.listFixedAssets({ limit: PAGE_SIZE, offset: o.page * PAGE_SIZE, includeDisposed: o.includeDisposed, query: o.query }),
    placeholderData: keepPreviousData,
  });
}

// The writes are silent (no global toast): the dialogs show a refusal on its
// field or raise the toast themselves.
const silent = { meta: { silentError: true } };

export function useCreateFixedAsset() {
  const invalidate = useInvalidateReports();
  return useMutation({
    mutationFn: (req: MessageInitShape<typeof CreateFixedAssetRequestSchema>) => financeClient.createFixedAsset(req),
    onSuccess: () => invalidate(),
    ...silent,
  });
}

export function useUpdateFixedAsset() {
  const invalidate = useInvalidateReports();
  return useMutation({
    mutationFn: (req: MessageInitShape<typeof UpdateFixedAssetRequestSchema>) => financeClient.updateFixedAsset(req),
    onSuccess: () => invalidate(),
    ...silent,
  });
}

export function useDisposeFixedAsset() {
  const invalidate = useInvalidateReports();
  return useMutation({
    mutationFn: (req: MessageInitShape<typeof DisposeFixedAssetRequestSchema>) => financeClient.disposeFixedAsset(req),
    onSuccess: () => invalidate(),
    ...silent,
  });
}
