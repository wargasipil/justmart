import { create, type DescMessage, type MessageInitShape, toBinary } from "@bufbuild/protobuf";
import { Code, ConnectError } from "@connectrpc/connect";
import { describe, expect, it } from "vitest";

import { BackupServiceErrSchema } from "@gen/backup_iface/v1/backup_pb";
import { ConnectorServiceErrSchema } from "@gen/connector_iface/v1/connector_pb";
import { CommonErrSchema } from "@gen/error_iface/v1/error_pb";
import { RecipeServiceErrSchema } from "@gen/inventory_iface/v1/recipe_pb";
import { KitchenServiceErrSchema } from "@gen/pos_iface/v1/kitchen_pb";
import { TableServiceErrSchema } from "@gen/pos_iface/v1/table_pb";
import { SettingsServiceErrSchema } from "@gen/settings_iface/v1/settings_pb";
import { AuthServiceErrSchema } from "@gen/user_iface/v1/auth_pb";
import { UserServiceErrSchema } from "@gen/user_iface/v1/users_pb";

import { describeError } from "./errors";
import { serverFieldError } from "./formErrors";
import i18n from "./i18n";

// Card E5: sign-in, users, Pengaturan, backups, printing and the restaurant's
// refusals read as sentences with their data, in id and en.

function wireError<D extends DescMessage>(token: string, code: Code, desc: D, init: MessageInitShape<D>): ConnectError {
  const err = new ConnectError(token, code);
  err.details.push({ type: desc.typeName, value: toBinary(desc, create(desc, init)) });
  return err;
}

const sp = (s: string) => s.replace(/\s/g, " ");

describe("typed errors: the rest (E5)", () => {
  it("sign-in, users, settings, backups and printing read as sentences @ERR-50", async () => {
    const wrong = wireError("auth.invalid_credentials", Code.Unauthenticated, AuthServiceErrSchema, {
      error: { case: "invalidCredentials", value: {} },
    });
    const locked = wireError("auth.too_many_attempts", Code.ResourceExhausted, AuthServiceErrSchema, {
      error: { case: "tooManyAttempts", value: { retryAfterSeconds: 42 } },
    });
    const role = wireError("user.role_not_in_pack", Code.FailedPrecondition, UserServiceErrSchema, {
      error: { case: "roleNotInPack", value: { role: "APOTEKER", businessType: "retail" } },
    });
    const short = wireError("user.password_too_short", Code.InvalidArgument, CommonErrSchema, {
      error: { case: "invalidField", value: { field: "password", rule: "min_len", min: 8n } },
    });
    const taken = wireError("user.email_taken", Code.AlreadyExists, CommonErrSchema, {
      error: { case: "taken", value: { entity: "user", field: "email", value: "kasir@toko.id", otherId: "u", otherName: "Sinta" } },
    });
    const logo = wireError("receipt_logo.too_large", Code.InvalidArgument, SettingsServiceErrSchema, {
      error: { case: "logoTooLarge", value: { maxMb: 2, maxMegapixels: 25 } },
    });
    const tooNew = wireError("backup.too_new", Code.FailedPrecondition, BackupServiceErrSchema, {
      error: { case: "tooNew", value: { name: "backup_x", backupSchema: 85n, serverSchema: 84n } },
    });
    const confirm = wireError("backup.confirm_mismatch", Code.InvalidArgument, BackupServiceErrSchema, {
      error: { case: "confirmMismatch", value: { expected: "Apotek Sehat" } },
    });
    const printer = wireError("print.printer_unreachable", Code.Unavailable, ConnectorServiceErrSchema, {
      error: { case: "printerUnreachable", value: { printer: "192.168.1.40:9100" } },
    });
    const session = wireError("auth.unauthenticated", Code.Unauthenticated, CommonErrSchema, {
      error: { case: "unauthenticated", value: { reason: "expired" } },
    });

    await i18n.changeLanguage("id");
    expect(describeError(wrong)).toBe("Email atau kata sandi salah.");
    expect(describeError(locked)).toBe("Terlalu banyak percobaan masuk. Coba lagi dalam 42 detik.");
    expect(describeError(role)).toBe("Peran APOTEKER tidak tersedia untuk jenis usaha ini.");
    expect(serverFieldError(short)).toEqual({ field: "password", message: "Kata sandi minimal 8 karakter" });
    expect(serverFieldError(taken)).toEqual({ field: "email", message: "Email kasir@toko.id sudah dipakai Sinta" });
    expect(describeError(logo)).toBe("Gambar logo terlalu besar. Maksimal 2 MB dan 25 juta piksel.");
    expect(describeError(tooNew)).toBe("Cadangan ini dibuat oleh versi Justmart yang lebih baru (skema 85, aplikasi ini 84). Perbarui aplikasi dulu.");
    expect(describeError(confirm)).toBe("Nama toko yang diketik tidak cocok. Ketik: Apotek Sehat");
    expect(describeError(printer)).toBe("Printer 192.168.1.40:9100 tidak menjawab. Periksa kabel dan dayanya lalu coba lagi.");
    expect(describeError(session)).toBe("Sesi Anda sudah berakhir. Silakan masuk lagi.");

    await i18n.changeLanguage("en");
    expect(describeError(wrong)).toBe("Wrong email or password.");
    expect(describeError(locked)).toBe("Too many sign-in attempts. Try again in 42 seconds.");
    expect(serverFieldError(short).message).toBe("Password must be at least 8 characters");
    expect(describeError(tooNew)).toContain("schema 85, this app 84");
    await i18n.changeLanguage("id");
  });

  it("restaurant refusals name the table, the station and the dish @ERR-50", async () => {
    const notEmpty = wireError("table.not_empty", Code.FailedPrecondition, TableServiceErrSchema, {
      error: { case: "notEmpty", value: { tableId: "t", tableName: "A1", itemCount: 3 } },
    });
    const split = wireError("table.split_qty_invalid", Code.InvalidArgument, TableServiceErrSchema, {
      error: { case: "splitQtyInvalid", value: { itemId: "i", productName: "Nasi goreng", requested: 5, onBill: 2 } },
    });
    const busy = wireError("kitchen.station_busy", Code.FailedPrecondition, KitchenServiceErrSchema, {
      error: { case: "stationBusy", value: { stationId: "s", stationName: "Bar", openTickets: 4 } },
    });
    const has = wireError("recipe.component_has_recipe", Code.FailedPrecondition, RecipeServiceErrSchema, {
      error: { case: "componentHasRecipe", value: { componentId: "c", componentName: "Saus sambal" } },
    });
    const seats = wireError("table.seats_invalid", Code.InvalidArgument, CommonErrSchema, {
      error: { case: "invalidField", value: { field: "seats", rule: "range", min: 0n, max: 99n } },
    });

    await i18n.changeLanguage("id");
    expect(describeError(notEmpty)).toBe("Meja A1 masih ada 3 menu: bayar bill-nya dulu.");
    expect(describeError(split)).toBe("Nasi goreng: diminta 5 porsi, di bill hanya ada 2.");
    expect(describeError(busy)).toBe("Stasiun Bar masih punya 4 tiket di layar dapur: selesaikan dulu.");
    expect(describeError(has)).toBe("Saus sambal punya resep sendiri; resep hanya satu tingkat.");
    expect(serverFieldError(seats)).toEqual({ field: "seats", message: "Kursi harus antara 0 sampai 99" });

    await i18n.changeLanguage("en");
    expect(sp(describeError(busy))).toBe("Station Bar still has 4 tickets on the kitchen screen: finish them first.");
    expect(describeError(notEmpty)).toBe("Table A1 still has 3 dishes: pay its bill first.");
    await i18n.changeLanguage("id");
  });
});
