import { useState } from "react";

import { TransferDialog } from "./parts/TransferDialog";

// useTransferDialog holds the "Pindahkan stok" form for a page: open(from?)
// opens it (empty, a new key each time) starting from that warehouse; render
// `dialog` once.
export function useTransferDialog() {
  const [s, setS] = useState<{ open: boolean; from?: string; n: number }>({ open: false, n: 0 });
  const open = (from?: string) => setS((x) => ({ open: true, from, n: x.n + 1 }));
  const dialog =
    s.n > 0 ? (
      <TransferDialog key={`move-${s.n}`} open={s.open} onOpenChange={({ open: o }) => setS((x) => ({ ...x, open: o }))} from={s.from} />
    ) : null;
  return { open, dialog };
}
