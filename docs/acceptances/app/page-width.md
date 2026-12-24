# Page widths on a desktop

frontend_v2 on San UI Kit 0.4.0 (v2.0.4, San 2026-12-24): a detail or document page (a product, a restock order, a
sale, a supplier, a Kas & bank account, a transfer, an opname, a resep, a user...) uses the whole content area on a
desktop; a create / edit form keeps its reading width (the kit's FormPage, 60rem); Profil and Notifikasi keep the
kit's 720 px; lists stay full width. One table in `frontend_v2/src/pageWidths.test.ts` classes every page.

|Id|Scenario Name|Test Type|Given|When|Then|Status|Fail Reason|
|-----|-----|-----|-----|-----|-----|-----|-----|
|WIDTH-1|Every page's width is a recorded decision|🟦 unit_test|<ul><li>every frontend_v2 file that renders AppShell.Page</li></ul>|<ul><li>the guard reads each file</li></ul>|<ul><li>each file is classed detail / form / reading / list in one table, and a new page fails until it is</li><li>detail and form pages use width="detail" (forms inside the kit's FormPage), Profil and Notifikasi width="form", lists no width</li></ul>|🟢 verified||
|WIDTH-2|Detail and document pages fill the screen|🟫 e2e_test|<ul><li>a product, a sent restock order, a cash sale, a supplier, a bank account</li><li>desktop 1920 px and 1280 px</li></ul>|<ul><li>the owner opens each one's page</li></ul>|<ul><li>the page spans the whole content area beside the menu (over 1200 px at 1920)</li></ul>|🟢 verified||
|WIDTH-3|A form and Profil keep their reading width|🟫 e2e_test|<ul><li>desktop 1920 px</li></ul>|<ul><li>open Restok baru (/purchasing/new), Profil and Notifikasi</li></ul>|<ul><li>the restock form stays at most 1000 px wide inside a full-width page</li><li>Profil and Notifikasi stay at 720 px</li></ul>|🟢 verified||
|WIDTH-4|The same pages on a phone|🟫 e2e_test|<ul><li>phone 390 px</li></ul>|<ul><li>open the product, restock order, sale, supplier, account, restock form and Profil pages</li></ul>|<ul><li>no page scrolls sideways</li></ul>|🟢 verified||
