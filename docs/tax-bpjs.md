# e-Faktur and BPJS (stubs)

Moved verbatim from the repo [CLAUDE.md](../CLAUDE.md) (2026-12-18) to keep that file under the agent context cap. These rules are as binding as CLAUDE.md's; HARD RULE bullets of these sections stay in CLAUDE.md. Relative links were rebased to resolve from `docs/`.

## e-Faktur / tax invoice (Phase 7 sub-project 2)
- **Bookkeeping only**, not a live DJP integration. The actual e-Nofa / DJP web-service client would need a digital certificate + merchant credentials that aren't wired today. The shipped pieces:
  - `nsfp_pool` table — the seller pre-purchases NSFP (Nomor Seri Faktur Pajak) ranges from DJP via e-Nofa, then imports the range via `TaxInvoiceService.ImportNsfpRange`. Each NSFP body is stored as `XXX.YY.NNNNNNNN`.
  - `TaxInvoiceService.ImportNsfpRange` / `ListNsfp` / `ListTaxInvoices` / `GetTaxInvoice`. Owner-only (List/Get also Pharmacist).
  - Customer fields: `npwp` (15-digit tax ID, free-text formatted) and `address`. Customers with a non-empty NPWP are treated as PKP/B2B.
  - `sales.tax_invoice_no` / `tax_invoice_code` / `tax_invoice_dpp` / `tax_invoice_ppn` / `tax_invoice_issued_at` — populated atomically in `CompleteSale` when the attached customer has an NPWP (`AssignTaxInvoiceForSaleTx` in [service/tax.go](../backend/internal/service/tax.go)).
- **Auto-assign rule** (inside `CompleteSale`'s tx): if the sale has a customer with non-empty NPWP, lock the lowest-numbered unused NSFP for the sale's fiscal year (`FOR UPDATE SKIP LOCKED`), mark it used, stamp the sale. If no NSFP is available, the whole `CompleteSale` rolls back with `FailedPrecondition` — better to fail loudly than miss a tax invoice.
- **PPN**: assumed 11% (Indonesia rate as of 2026). DPP = total × (100/111); PPN = total - DPP. `total` is VAT-inclusive (apotek convention).
- **CSV export**: client-side via [lib/csv.ts](../frontend/src/lib/csv.ts) on the `/tax` route — DPP/PPN/total in BIGINT minor units (whole rupiah), one row per issued invoice. Suitable as a base for SPT Masa PPN reconciliation; map columns to the DJP CSV layout in a follow-up if you ever submit electronically.
- **Route**: `/tax` (OWNER only) — tabs Issued invoices / NSFP pool. Sidebar entry "Tax" / "Pajak".

## BPJS Kesehatan (Phase 7 sub-project 3 — STUB)
- **Local claim tracking only.** The actual BPJS API client requires merchant credentials + Apotek-Vendor certification with BPJS. Today `BpjsClaimService.SubmitClaim` is a stub that flips DRAFT→SUBMITTED with a timestamp; no HTTP call is made. Wire a real client in [service/bpjs.go](../backend/internal/service/bpjs.go) where the `TODO: real BPJS HTTP call goes here` comment lives.
- **Schema** (`bpjs_claims`): one row per claim; FKs to `sales` + `customers`; status enum `DRAFT|SUBMITTED|APPROVED|REJECTED|PAID`; `external_ref` slot for the BPJS response code.
- **RPCs**: `ListClaims`, `GetClaim`, `CreateClaim` (from a sale, requires customer with `bpjs_no`), `SubmitClaim` (stub), `ResolveClaim` (manual ack: APPROVED/REJECTED/PAID + external_ref + note). OWNER + PHARMACIST.
- **Route**: `/bpjs`. Sidebar shows it when the user has a role with access.
