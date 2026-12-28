# Phone app: saving a shop's server (Pengaturan ▸ Aplikasi HP)

The Justmart phone app (Flutter, `flutter/` submodule, cards JMF*) adds a
shop's server on first run by **scanning a QR** shown on the shop PC or by
typing the address. This page is the contract between the two sides: the web
side (card JMF-QR) builds the QR, the app side (card JMF4) reads it.

## Where the QR lives

- frontend_v2 **Pengaturan ▸ Aplikasi HP** (group Perangkat, after
  Pencetakan). Pemilik only: Pengaturan is OWNER-gated in the router, and both
  RPCs below are `allowed_roles = ROLE_OWNER` (pinned by
  `internal/auth/phone_app_policy_test.go`).
- The section shows: the QR, the shop name, the LAN address (a choice when the
  PC has several; the QR follows the choice), the remote address field
  (saved on its own button) with a link to Akses jarak jauh, copy buttons on
  both addresses, and a warning when the server listens on 127.0.0.1 only.

## Server side

`settings_iface.v1.SettingsService`:

- **`GetPhoneAppConnect`** returns `shop_name` (Umum ▸ Nama aplikasi, else the
  built-in brand: "Apotek" in a pharmacy, "Justmart" elsewhere),
  `listen_host` / `listen_port` (config `server.host` / `server.port`; port 0 =
  8080), `lan_addresses` (each: `ip`, `interface_name`, `preferred`, `url`,
  `payload`), `lan_reachable`, `remote_url`, and `payload` (the first
  address's, or remote-only when there is no LAN address, or `""`).
  - LAN addresses = the PC's **private IPv4** addresses (10/8, 172.16/12,
    192.168/16) on adapters that are up. Skipped: loopback, link-local
    (169.254/16), IPv6, public and CGNAT addresses, and adapters whose name
    looks virtual (Docker, `vEthernet` = WSL / Hyper-V, VirtualBox, VMware,
    bridges, Tailscale/ZeroTier/tun/tap). The adapter of the default route
    (the local address of a UDP "connect" to 8.8.8.8, no packet is sent)
    comes first with `preferred = true`; without a route the first address
    is preferred.
  - `server.host` = `0.0.0.0` / `::` / empty: every adapter is listed. One
    specific IPv4: only that address. `127.0.0.1` / `localhost` / `::1`:
    `lan_reachable = false`, no addresses, and the screen shows the warning
    "Server hanya mendengarkan 127.0.0.1 … Ubah server.host di config.yaml".
  - Pure parts in `internal/service/settings/phone_app_net.go`
    (`PhoneConnectPayload`, `lanAddresses`, `normaliseRemoteURL`), handlers
    in `phone_app.go`.
- **`SetPhoneAppRemoteUrl`** stores the address the shop is reachable on from
  outside, in `app_settings` key `phone_app_remote_url` (no migration). The
  server cannot know it: a Cloudflare token tunnel keeps its public hostname
  in Cloudflare, and `GetTunnelSettings` has no hostname. So the owner types it
  once. Rules: trimmed; a bare host gets `https://`; the stored form is
  `https://host[:port]` (host lower-cased, trailing `/` and `:443` dropped);
  `http://` or another scheme is refused with rule `https`; a path, query,
  fragment or `user:password@` with rule `format`; over 255 characters with
  `max_len`. Error: `settings.remote_url_invalid` (InvalidArgument,
  `CommonErr.InvalidField{field: "remote_url", rule}`). `""` clears it.

## The payload (v1)

```
justmart://connect?v=1&name=<shop name>&lan=<http://ip:port>&remote=<https://host>
```

Written by `PhoneConnectPayload` (Go). Rules for the writer:

- Parameters in this order: `v`, `name`, `lan`, `remote`.
- Every value is percent-encoded (RFC 3986 unreserved characters kept, a
  space as `%20`, never `+`). So `:` and `/` inside the addresses are encoded.
- `lan` is left out when there is no LAN address (loopback listen);
  `remote` is left out when none is saved. At least one of them is present;
  with neither there is no QR.
- **Never** a password, a token, a session, or the tunnel token. The QR is
  shown on a screen and may be photographed; it only says where the server is.
  Each user still signs in with their own account in the app.

Rules for the reader (the app):

1. The scheme must be `justmart` and the host `connect` (case-insensitive);
   anything else is "not a Justmart QR".
2. Read the query with a standard URI parser and percent-decode every value.
   Treat `+` as a space too (be lenient with hand-made QRs).
3. `v`: an integer. `1` = this spec. A higher version is still read with
   these rules (later versions only ADD parameters); a missing or non-numeric
   `v` = not a Justmart QR.
4. Ignore every parameter you do not know (forward compatibility).
5. `name`: display label only, never trusted for anything else. Empty =
   show the address instead.
6. `lan` must be `http://` or `https://` with a host; `remote` must be
   `https://` with a host. Drop an address that breaks this; if none is
   left, the QR is unusable.
7. The app appends `/api` itself for Connect calls (the server serves the
   API under `/api`). Before saving, check the address answers the public
   `SettingsService.GetBranding` (business type + app title).

### Examples

Shop with a LAN address and a remote address:

```
justmart://connect?v=1&name=Apotek%20Sehat&lan=http%3A%2F%2F192.168.1.10%3A8080&remote=https%3A%2F%2Fapotek-sehat.example.com
```

→ name `Apotek Sehat`, lan `http://192.168.1.10:8080`,
remote `https://apotek-sehat.example.com`.

No remote address saved:

```
justmart://connect?v=1&name=Toko%20Makmur&lan=http%3A%2F%2F192.168.0.5%3A8080
```

Server on 127.0.0.1 only, remote address saved (works only outside the
shop Wi-Fi, through the tunnel):

```
justmart://connect?v=1&name=Justmart&remote=https%3A%2F%2Fshop.example.com
```

## Tests (acceptance rows, docs/acceptances/app/settings.md)

- SET-24 payload with and without remote (Go unit + RPC).
- SET-25 private-address filtering, preferred first, loopback listen =
  `lan_reachable` false.
- SET-26 only the Pemilik gets the two RPCs (policy).
- SET-27 remote address validation + clear (RPC, both engines).
- SET-28 the section's QR decodes to the payload (vitest: the SVG is
  rasterised with resvg and decoded with jsQR).
- SET-29 the section in the browser (Pemilik: loopback warning, remote
  address refused / saved / cleared, the QR follows the LAN choice).
- SET-30 Kasir and Admin never see it (page + both RPCs refused).
