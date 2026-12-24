# App icon: one Justmart icon everywhere

Card IC1 (San picked the icon on 2026-12-23): Justmart has ONE app icon, a white receipt with a green check on the indigo
getresolved tile, in every shop type (apotek, toko, restoran). It is the browser tab icon, the phone home-screen icon
(apple-touch + web manifest), the logo beside the app name in the top bar and on the sign-in page, the icon of
`justmart.exe` and the print connector in Explorer and on the taskbar, the installer's setup program and its shortcuts,
and the user manual's tab icon. Two drawings: FULL (48 px and up) and SMALL (32 px and below, bigger receipt, two lines,
bigger check). Every file is rendered from `branding/justmart-icon{,-small}.svg` by `make icons` and committed
(docs/packaging.md "App icon"). The old `/lama` screens keep their own favicon.

|Id|Scenario Name|Test Type|Given|When|Then|Status|Fail Reason|
|-----|-----|-----|-----|-----|-----|-----|-----|
|BRAND-1|The browser points at the one Justmart icon in every shop type|🟦 unit_test|<ul><li>frontend_v2's three packs and its index.html</li></ul>|<ul><li>the tab, phone and logo icons are read</li></ul>|<ul><li>every pack's tab icon is /favicon.svg</li><li>index.html links /favicon.svg, /favicon-32.png, /favicon-16.png, /apple-touch-icon.png and /manifest.webmanifest, and each file exists</li><li>the manifest is named Justmart, indigo (#4F46E5), with its 192 and 512 icons</li><li>the SVGs are the branding drawings (SMALL for the tab and the manual, FULL for the big logo); the old per-type favicons are gone</li></ul>|🟢 verified||
|BRAND-2|The server hands out the icon files with the right types|🟦 unit_test|<ul><li>frontend_v2's public files served by the app's web handler</li></ul>|<ul><li>each icon file is requested</li></ul>|<ul><li>the SVGs are image/svg+xml, the PNGs image/png, the manifest application/manifest+json</li><li>/favicon.svg is the receipt drawing; every icon the manifest lists is served</li></ul>|🟢 verified||
|BRAND-3|Every shop type shows the Justmart icon in the tab, the top bar and on the sign-in page|🟫 e2e_test|<ul><li>a pharmacy, a shop and a restaurant</li></ul>|<ul><li>the owner opens a page on a desktop (light and dark) and on a phone (dark), and the sign-in page is opened</li></ul>|<ul><li>the page's tab icons are the Justmart icon (svg + 32 + 16 png) with the apple-touch icon and the manifest</li><li>the logo beside the app name is the SMALL drawing at 28 px, loaded; the sign-in page shows the FULL drawing</li></ul>|🟢 verified||
|BRAND-4|The Windows icon file has every size|🟦 unit_test|<ul><li>branding/justmart.ico</li></ul>|<ul><li>its frames are read</li></ul>|<ul><li>16, 24, 32, 48, 64, 128 and 256 px, each a PNG</li></ul>|🟢 verified||
|BRAND-5|The resource objects the linker takes in hold the current icon|🟦 unit_test|<ul><li>cmd/server and cmd/connector rsrc_windows_amd64.syso</li></ul>|<ul><li>their icon group is read</li></ul>|<ul><li>every frame equals the committed justmart.ico (a changed drawing with a stale .syso fails: run make icons)</li></ul>|🟢 verified||
|BRAND-6|justmart.exe and the connector carry the icon|🟦 unit_test|<ul><li>the programs built the way every Windows build path builds them (GOOS=windows go build ./cmd/&lt;app&gt;)</li></ul>|<ul><li>the built exe's resources are read</li></ul>|<ul><li>each carries the Justmart icon group with every frame of justmart.ico, so Explorer, the taskbar, the installer's shortcuts and Apps &amp; features show it</li><li>a Linux build (the Docker image) ignores the Windows-only object</li></ul>|🟢 verified||
