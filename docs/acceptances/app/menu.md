# Menu

The frontend_v2 menu (one list of pages drives the menu, the router and the role gates: `app/pages.ts`).

|Id|Scenario Name|Test Type|Given|When|Then|Status|Fail Reason|
|-----|-----|-----|-----|-----|-----|-----|-----|
|MENU-1|Gudang sits under Inventori, for the owner only|🟦 unit_test|<ul><li>roles Pemilik and Admin</li></ul>|<ul><li>the menu is built</li></ul>|<ul><li>the owner's Inventori group ends with Gudang and Gudang is no longer a top-level item</li><li>Admin sees neither Gudang nor Pengaturan</li></ul>|🟢 verified||
