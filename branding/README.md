# Justmart app icon

`justmart-icon.svg` (FULL, 48 px and up) and `justmart-icon-small.svg` (SMALL, 32 px and below) are the source of
every icon file Justmart ships: the browser tab, the phone home screen, the in-app logo, `justmart.exe`, the print
connector, the installer and the user manual. San picked the drawing on 2026-12-23 (card IC1).

After changing a drawing: `npm ci` in `frontend_v2/` (for `@resvg/resvg-js`), then `make icons` at the repo root.
It renders `png/`, `justmart.ico`, the frontend_v2 and user_manual public icons and the web manifest
(`make-icons.mjs`), and re-makes `backend/cmd/{server,connector}/rsrc_windows_amd64.syso` (go-winres). Commit all of
them: no build runs these tools. Details: `docs/packaging.md` "App icon".
