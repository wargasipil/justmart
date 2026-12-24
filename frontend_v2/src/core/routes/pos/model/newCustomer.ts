// newCustomerPrefill: what "+ Pelanggan baru" in the Kasir's "Pilih
// pelanggan" puts in the new customer's form from the search text. A number
// (digits, with the + ( ) - and spaces a phone is written with) is a phone;
// anything else is a name. Empty text fills nothing.
export function newCustomerPrefill(search: string): { name: string; phone: string } {
  const q = search.trim();
  if (q === "") return { name: "", phone: "" };
  if (/\d/.test(q) && /^[0-9 +()-]+$/.test(q)) return { name: "", phone: q };
  return { name: q, phone: "" };
}
