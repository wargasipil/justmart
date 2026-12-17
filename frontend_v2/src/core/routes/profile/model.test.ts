import { describe, expect, it } from "vitest";

import { resolveActive } from "../../lib/warehouse";
import { checkPassword, initials, passwordRules } from "./model";

describe("profile", () => {
  it("ticks the new password's checks and names what is wrong by field @PROF-4", () => {
    expect(passwordRules("lama1234", "baru5678")).toEqual({ length: true, mix: true, differs: true });
    expect(passwordRules("lama1234", "lama1234")).toMatchObject({ differs: false });
    expect(passwordRules("", "abcdefgh")).toMatchObject({ mix: false });
    expect(passwordRules("", "a1")).toMatchObject({ length: false });
    expect(checkPassword("lama1234", "baru5678", "baru5678")).toEqual({});
    expect(checkPassword("", "pendek", "lain")).toEqual({ current: "pw.err.current", next: "pw.err.rules", repeat: "pw.err.repeat" });
  });

  it("a session works in its picked warehouse, else the user's default, else the first @PROF-5", () => {
    const list = [
      { id: "a", name: "Depan", isDefault: false },
      { id: "b", name: "Belakang", isDefault: true },
    ];
    expect(resolveActive(list, "a")).toBe("a");
    expect(resolveActive(list, "gone")).toBe("b");
    expect(resolveActive(list, null)).toBe("b");
    expect(resolveActive([{ id: "a", isDefault: false }], null)).toBe("a");
    expect(resolveActive([], null)).toBe("");
  });

  it("shows the first letters of the first two words when there is no photo @PROF-6", () => {
    expect(initials("heri santoso dev")).toBe("HS");
    expect(initials("  rina  ")).toBe("R");
    expect(initials("")).toBe("");
  });
});
