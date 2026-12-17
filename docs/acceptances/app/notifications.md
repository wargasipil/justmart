# Notifications (top-bar bell)

The bell in frontend_v2's top bar (desktop and phone). Sources: low stock (ListLowStock, the owner and the admin), transfer requests waiting on the viewer, and (the owner only) a new version of the app (CheckUpdate).

|Id|Scenario Name|Test Type|Given|When|Then|Status|Fail Reason|
|-----|-----|-----|-----|-----|-----|-----|-----|
|BELL-1|The bell lists low stock, empty shelves first|🟦 unit_test|<ul><li>products of the active warehouse at or under the low-stock threshold</li></ul>|<ul><li>a manager opens the bell</li></ul>|<ul><li>empty shelves first in red, then low stock in amber</li><li>each opens its product</li></ul>|🟢 verified||
|BELL-2|Read per device, back to unread when stock drops|🟦 unit_test|<ul><li>the bell's items read on this device</li></ul>|<ul><li>a product's stock drops further</li></ul>|<ul><li>it comes back unread</li><li>read marks of products no longer listed are dropped</li></ul>|🟢 verified||
|BELL-3|The owner's bell says a new version is out|🟦 unit_test|<ul><li>CheckUpdate reports a newer release</li></ul>|<ul><li>the owner's bell is built</li></ul>|<ul><li>"Pembaruan tersedia: &lt;version&gt;" opens Pengaturan › Pembaruan</li><li>read per device by version: the next release comes back unread; nothing when there is no update</li></ul>|🟢 verified||
|BELL-4|More low stock than the bell lists is counted, not hidden|🟦 unit_test|<ul><li>ListLowStock lists a page of products and a larger total</li></ul>|<ul><li>the bell is built</li></ul>|<ul><li>one more item says how many other products are low</li><li>the badge counts every unread low product (the old bell's total)</li></ul>|🟢 verified||
|BELL-5|The bell's badge is the low-stock total|🟫 e2e_test|<ul><li>53 products with no stock, role Pemilik</li><li>desktop 1280 px and phone 390 px</li></ul>|<ul><li>open the dashboard; open Notifikasi on the phone</li></ul>|<ul><li>the badge reads 53</li><li>the list ends with "3 produk lain juga menipis · Di sini tampil 50 dari 53"</li></ul>|🟢 verified||
