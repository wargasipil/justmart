import { describe, expect, it } from "vitest";

import { Role } from "@gen/auth_iface/v1/policy_pb";

import { canCreateCustomer } from "../../../lib/roles";
import { newCustomerPrefill } from "./newCustomer";

describe("Kasir: + Pelanggan baru", () => {
  it("the search text pre-fills Nama, or Telepon when it is a number @POS-29", () => {
    expect(newCustomerPrefill("")).toEqual({ name: "", phone: "" });
    expect(newCustomerPrefill("   ")).toEqual({ name: "", phone: "" });
    expect(newCustomerPrefill(" Bu Tini ")).toEqual({ name: "Bu Tini", phone: "" });
    expect(newCustomerPrefill("081234567890")).toEqual({ name: "", phone: "081234567890" });
    expect(newCustomerPrefill("+62 812-3456")).toEqual({ name: "", phone: "+62 812-3456" });
    // a name that holds a digit stays a name; punctuation alone is no phone
    expect(newCustomerPrefill("Toko 88")).toEqual({ name: "Toko 88", phone: "" });
    expect(newCustomerPrefill("-")).toEqual({ name: "-", phone: "" });
  });

  it("only roles that may add a customer see the button", () => {
    for (const r of [Role.OWNER, Role.PHARMACIST, Role.CASHIER, Role.APOTEKER]) expect(canCreateCustomer(r)).toBe(true);
    for (const r of [Role.WAITER, Role.KITCHEN, Role.UNSPECIFIED, undefined]) expect(canCreateCustomer(r)).toBe(false);
  });
});
