# Justmart frontend_v2

The new Justmart frontend, built on [San UI Kit](https://github.com/wargasipil/san_ui_kit)
(`@wargasipil/san-ui-kit` from npm). It follows the kit's guidelines and example pages.
It is built screen by screen next to the old `frontend/`, which stays the shipped UI
(embedded in the binary) until v2 matches it.

Stack: React 19, Chakra UI 3.38 through the kit, react-router 8, TanStack Query 5,
i18next, ConnectRPC (connect-es v1, same as the old frontend).

## Run

```sh
npm ci
npm run dev        # http://127.0.0.1:5176, /api proxied to the backend
```

The proxy targets `http://127.0.0.1:8080` (`make run`); set `JUSTMART_API` to point
it elsewhere. Both frontends use the same token keys, so a session from one works in
the other on the same origin.

Checks: `npm run typecheck`, `npm test` (unit), `npm run build`.

## Shared with the old frontend (not copied)

- `@gen/*` = `../frontend/src/gen` (the `buf generate` output). `vite.config.ts`
  dedupes `@bufbuild/protobuf` / `@connectrpc/*` and `tsconfig.json` maps them, so the
  generated files use this folder's packages.
- `@locales/*` = `../frontend/src/locales`. Texts only v2 has live in `src/locales/`
  under `v2.*`, merged on top.

## Layout

- `src/app/pages.ts`: every page with its path, label, icon, roles and the card that
  builds it. The menu (`menu.ts`), the router (`router.tsx`) and the role gates
  (`guards.tsx`) are all built from it. Pages not moved yet show a placeholder.
- `src/app/Shell.tsx`: the kit AppShell (sidebar, top bar, phone bottom bar).
- `src/app/QueryArea.tsx`: renders a query by the kit's loading rules (skeleton after
  0.3 s, slow line at 10 s, give up at 30 s, failed load = error toast + empty area).
- `src/lib/`: transport (tokens, refresh, `X-Warehouse-Id`), clients, auth, i18n,
  query client (load/save error toasts), errors, roles.
- `src/routes/`: Login, Home (dashboard stand-in), Account (`/profile`), status pages.
