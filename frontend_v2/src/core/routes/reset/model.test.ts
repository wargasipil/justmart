import { describe, expect, it } from "vitest";

import { checkReset, resetLink, resetRefusal, resetRules, tokenFromSearch } from "./model";

describe("reset", () => {
  it("checks the token and the new password by field before sending @RESET-3", () => {
    expect(resetRules("baru5678")).toEqual({ length: true, mix: true });
    expect(resetRules("abcdefgh")).toEqual({ length: true, mix: false });
    expect(resetRules("a1")).toEqual({ length: false, mix: true });
    expect(checkReset("tok", "baru5678", "baru5678")).toEqual({});
    expect(checkReset("  ", "pendek", "lain")).toEqual({ token: "token", next: "rules", repeat: "repeat" });
  });

  it("names a refused token as not known, used or expired, on the token field @RESET-3", () => {
    expect(resetRefusal("password_reset.token_invalid")).toEqual({ field: "token", problem: "invalid", key: "invalid" });
    expect(resetRefusal("password_reset.token_used")).toMatchObject({ field: "token", problem: "used" });
    expect(resetRefusal("password_reset.token_expired")).toMatchObject({ field: "token", problem: "expired" });
    expect(resetRefusal("password_reset.password_too_short")).toEqual({ field: "next", key: "rules" });
    expect(resetRefusal("password_reset.token_required")).toEqual({ field: "token", key: "token" });
    // Anything else is not the form's: a toast says it.
    expect(resetRefusal("internal error")).toBeUndefined();
  });

  it("a link carries the token to /reset and back @RESET-3", () => {
    const link = resetLink("http://127.0.0.1:8080/", "ab+c/d=");
    expect(link).toBe("http://127.0.0.1:8080/reset?token=ab%2Bc%2Fd%3D");
    expect(tokenFromSearch(new URL(link).search)).toBe("ab+c/d=");
    expect(tokenFromSearch("?token=%20xyz%20")).toBe("xyz");
    expect(tokenFromSearch("")).toBe("");
  });
});
