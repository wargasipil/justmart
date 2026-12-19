// Saluran penjualan's server reads and writes (card R9). Every write refreshes
// the channels, the menu items' channel prices and the money accounts (a new
// channel may make its wallet).
import { createClient } from "@connectrpc/connect";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";

import { ChannelService } from "@gen/pos_iface/v1/channel_pb";

import { transport } from "../../../core/lib/transport";
import { activeWarehouseId } from "../../../core/lib/warehouse";
import type { ChannelDraft } from "./model";
import { inputOf } from "./model";

export const channelClient = createClient(ChannelService, transport);

const KEY = ["channels"] as const;

// useChannels: the outlet's channels (enabledOnly = the Kasir's picker).
export function useChannels(enabledOnly = false, enabled = true) {
  return useQuery({
    queryKey: [...KEY, "list", activeWarehouseId(), enabledOnly],
    queryFn: async () => (await channelClient.listChannels({ enabledOnly, limit: 100 })).channels,
    enabled,
    staleTime: 30_000,
  });
}

export function useProductChannelPrices(productId: string) {
  return useQuery({
    queryKey: [...KEY, "prices", activeWarehouseId(), productId],
    queryFn: () => channelClient.getProductChannelPrices({ productId }),
    enabled: !!productId,
  });
}

function useChannelWrite<V, R>(fn: (v: V) => Promise<R>) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: fn,
    meta: { silentError: true },
    onSettled: () => {
      void qc.invalidateQueries({ queryKey: KEY });
      void qc.invalidateQueries({ queryKey: ["money"] });
    },
  });
}

export const useCreateChannel = () => useChannelWrite((d: ChannelDraft) => channelClient.createChannel({ channel: inputOf(d) }));
export const useUpdateChannel = () => useChannelWrite((v: { id: string; draft: ChannelDraft }) => channelClient.updateChannel({ id: v.id, channel: inputOf(v.draft) }));
export const useDeleteChannel = () => useChannelWrite((id: string) => channelClient.deleteChannel({ id }));
export const useSetProductChannelPrices = () =>
  useChannelWrite((v: { productId: string; prices: { channelId: string; price: bigint }[] }) =>
    channelClient.setProductChannelPrices({ productId: v.productId, prices: v.prices }),
  );
