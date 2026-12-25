import { Code, ConnectError } from "@connectrpc/connect";
import { create } from "@bufbuild/protobuf";
import { describe, expect, it } from "vitest";

import { Role } from "@gen/auth_iface/v1/policy_pb";
import { CommonErrSchema } from "@gen/error_iface/v1/error_pb";

import { passwordProblem } from "./password";
import { signOutReason } from "./transport";
import { outOfPackCounts, outOfPackLines } from "../routes/users/outOfPack";
import { passwordRules } from "../routes/profile/model";
import { resetRefusal, resetRules } from "../routes/reset/model";

// card BF2 (v2.1.1): one password rule, the sign-out reason, the out-of-pack
// warning per role.

describe("one password rule", () => {
  it("is the same for a new user, the owner's set password, Profil and /reset @PROF-13", () => {
    expect(passwordProblem("abc1")).toBe("validation.passwordMin");
    expect(passwordProblem("abcdefgh")).toBe("validation.passwordMix");
    expect(passwordProblem("12345678")).toBe("validation.passwordMix");
    expect(passwordProblem("kasir123")).toBeUndefined();
    for (const pw of ["abc1", "abcdefgh", "12345678", "kasir123"]) {
      const ok = passwordProblem(pw) === undefined;
      const r = resetRules(pw);
      expect(r.length && r.mix).toBe(ok);
      const p = passwordRules("lama", pw);
      expect(p.length && p.mix).toBe(ok);
    }
    expect(resetRefusal("password_reset.password_weak")).toEqual({ field: "next", key: "rules" });
  });
});

describe("why a session ended", () => {
  const unauth = (reason: string) => {
    const d = create(CommonErrSchema, { error: { case: "unauthenticated", value: { reason } } });
    return new ConnectError("auth.unauthenticated", Code.Unauthenticated, undefined, [{ desc: CommonErrSchema, value: d }]);
  };
  it("names a password change and a deactivated account @PROF-13", () => {
    expect(signOutReason(unauth("password_changed"))).toBe("password");
    expect(signOutReason(new ConnectError("auth.account_disabled", Code.PermissionDenied))).toBe("disabled");
    expect(signOutReason(unauth("expired"))).toBe("");
    expect(signOutReason(unauth("reused"))).toBe("");
    expect(signOutReason(new Error("offline"))).toBe("");
  });
});

describe("out-of-pack warning", () => {
  it("names the roles it really counts @PACK-16", () => {
    const users = [
      { role: Role.APOTEKER, active: true },
      { role: Role.APOTEKER, active: true },
      { role: Role.APOTEKER, active: false },
      { role: Role.WAITER, active: true },
      { role: Role.KITCHEN, active: true },
      { role: Role.CASHIER, active: true },
    ];
    const retail = [Role.OWNER, Role.PHARMACIST, Role.CASHIER];
    const counts = outOfPackCounts(users, retail);
    expect(counts).toEqual([
      { role: Role.APOTEKER, count: 2 },
      { role: Role.WAITER, count: 1 },
      { role: Role.KITCHEN, count: 1 },
    ]);
    const lines = outOfPackLines(counts, { [Role.APOTEKER]: Role.CASHIER });
    expect(lines.map((l) => [l.key, l.role, l.alias])).toEqual([
      ["outOfPackAlias", Role.APOTEKER, Role.CASHIER],
      ["outOfPackNone", Role.WAITER, undefined],
      ["outOfPackNone", Role.KITCHEN, undefined],
    ]);
    expect(outOfPackCounts(users.slice(5), retail)).toEqual([]);
  });
});
