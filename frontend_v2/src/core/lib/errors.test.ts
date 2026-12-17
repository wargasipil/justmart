import { Code, ConnectError } from "@connectrpc/connect";
import { describe, expect, it } from "vitest";

import { describeError, missingKind } from "./errors";
import i18n from "./i18n";

describe("error words", () => {
  it("never shows the server's English for a missing or someone else's record @LINK-2", async () => {
    await i18n.changeLanguage("id");
    const notFound = new ConnectError("purchase order not found", Code.NotFound);
    const denied = new ConnectError("can only view own sale", Code.PermissionDenied);
    expect(describeError(notFound)).toBe(i18n.t("v2.errors.notFound"));
    expect(describeError(notFound)).not.toMatch(/purchase order/);
    expect(describeError(denied)).toBe(i18n.t("v2.errors.permissionDenied"));
    expect(describeError(denied)).not.toMatch(/own sale/);
    // a known server token still wins over the code
    expect(describeError(new ConnectError("product.sku_taken", Code.AlreadyExists))).not.toMatch(/sku_taken/);
    // pages show these as their state, never as a retry toast
    expect(missingKind(notFound)).toBe("notFound");
    expect(missingKind(denied)).toBe("noAccess");
    expect(missingKind(new ConnectError("boom", Code.Internal))).toBeUndefined();
    expect(missingKind(new Error("x"))).toBeUndefined();
  });
});
