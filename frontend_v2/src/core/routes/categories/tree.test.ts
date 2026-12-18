import { describe, expect, it } from "vitest";

import { noteOf } from "./tree";

// A category's "Perlu resep" mark is a pharmacy word: the list's description
// shows it only where the pack sells on prescription. A category marked while
// the shop was a pharmacy keeps the mark (an edit in retail does not clear it),
// it is just not shown.
describe("category prescription mark @RETAIL-2", () => {
  const marked = { note: "Sabun dan sampo", prescriptionOnly: true };
  it("leads the description in a pharmacy", () => {
    expect(noteOf(marked, "Perlu resep")).toBe("Perlu resep · Sabun dan sampo");
    expect(noteOf({ note: "", prescriptionOnly: true }, "Perlu resep")).toBe("Perlu resep");
  });
  it("is left out where the pack sells nothing on prescription", () => {
    expect(noteOf(marked, null)).toBe("Sabun dan sampo");
    expect(noteOf({ note: "", prescriptionOnly: true }, null)).toBe("");
  });
});
