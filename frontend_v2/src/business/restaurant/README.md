# Restaurant pack (placeholder)

Nothing here yet, on purpose: this folder only reserves the place of the
restaurant business pack. It has no routes, no menu and no code, so no build
output contains a restaurant chunk.

The pack is built by card R1 onward (plan: the restaurant analysis of card
R0, decisions in `justmart_restaurant_decisions.md`). Until then a server
configured with `business.type: restaurant` refuses to start with
"the restaurant pack is not available in this build yet".

When it lands it fills the same contract as `../pharmacy` and `../retail`
(`src/core/pack/types.ts`): its pages and routes, its work routes (`/pos` =
Kasir resto, the waiter's floor, the kitchen screen), its menu, glossary,
roles (Pelayan, Dapur), brand and features; a loader in `src/packs.ts`; and its
services in the server's pack gate table (`backend/internal/business/gate.go`).
It may import `src/core`, never another pack.
