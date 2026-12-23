# Choice selects (frontend_v2)

Every choice list in frontend_v2 is Chakra's `Select`: plain lists through the one shared
`core/components/ChoiceSelect`, rich rows (icons, two lines) through their own Select
(WarehouseSelect, AccountSelect). Never the browser's native list box (card S1, San 2026-12-23,
after the unit picker in Terima barang showed as the native drop-down).

|Id|Scenario Name|Test Type|Given|When|Then|Status|Fail Reason|
|-----|-----|-----|-----|-----|-----|-----|-----|
|CHOICE-1|No native select anywhere in frontend_v2|🟦 unit_test|<ul><li>frontend_v2's source</li></ul>|<ul><li>the sources are scanned</li></ul>|<ul><li>no `NativeSelect`, no raw `&lt;select&gt;` (choices go through ChoiceSelect or a rich Chakra Select)</li></ul>|🟢 verified||
|CHOICE-2|A select in a dialog works by keyboard and mouse, and the form posts the choice|🟫 e2e_test|<ul><li>the owner opens Pengguna ▸ Tambah pengguna (Peran starts at Kasir)</li></ul>|<ul><li>types A on the closed Peran select, opens it with Enter and closes it with Escape, opens it with the mouse, picks with ArrowDown + Enter, then clicks Admin and saves</li></ul>|<ul><li>A chooses Admin; Escape closes only the menu (the dialog stays); the open menu sits over the dialog, nothing covers it; ArrowDown + Enter chooses Kasir; the user is saved as Admin</li></ul>|🟢 verified||
|CHOICE-3|On a phone the menu fits the screen and a long list scrolls inside it|🟫 e2e_test|<ul><li>a 390 px phone</li></ul>|<ul><li>the owner opens Peran in Tambah pengguna, then Bulan (13 choices) in Pengaturan pajak</li></ul>|<ul><li>each menu lies inside the screen with nothing covering it; the month menu scrolls inside itself; the page never scrolls sideways; Desember can be scrolled to and chosen</li></ul>|🟢 verified||
|CHOICE-4|A filter select opens over its popover or sheet and writes the URL|🟫 e2e_test|<ul><li>a Kasir user exists</li></ul>|<ul><li>the owner opens Analitik's filter (desktop popover, phone sheet) and picks the Kasir in its cashier select</li></ul>|<ul><li>the menu shows over the popover / sheet; the pick puts `user=` in the URL and the chip names the Kasir</li></ul>|🟢 verified||
