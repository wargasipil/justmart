// The opening balance of an account as the server keeps it (v2.0.3,
// SetOpeningBalance): every correction undoes the opening in force with a
// reversing OPENING_BALANCE entry and posts a new one, so the account's
// opening is the sum of the opening entries still in force, dated at the
// earliest of them. A 0 entry moves nothing: it only gives the day when no
// other opening is in force. Mirrors the server's liveOpenings
// (backend/internal/service/finance/set_opening_balance.go). Pure, unit-tested.

export interface OpeningEntryLike {
  amount: bigint;
  occurredAt: bigint;
  reversalOfId: string;
  reversedById: string;
}

export interface Opening {
  balance: bigint;
  // unix seconds of the opening moment (fallback when there is none)
  at: bigint;
}

export function openingOf(entries: readonly OpeningEntryLike[], fallback: bigint): Opening {
  let balance = 0n;
  let at = 0n;
  let zeroAt = 0n;
  for (const e of entries) {
    if (e.reversalOfId || e.reversedById) continue;
    if (e.amount === 0n) {
      if (!zeroAt || e.occurredAt < zeroAt) zeroAt = e.occurredAt;
      continue;
    }
    balance += e.amount;
    if (!at || e.occurredAt < at) at = e.occurredAt;
  }
  return { balance, at: at || zeroAt || fallback };
}

// openingParam is the address flag that opens the "Saldo awal" dialog on an
// account's page (the bell's link for an account Justmart made at 0).
export const OPENING_PARAM = "opening";
