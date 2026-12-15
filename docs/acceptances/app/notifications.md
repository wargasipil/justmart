# Notifications (top-bar bell)

The bell in frontend_v2's top bar (desktop and phone). Its only source is low stock (ListLowStock), shown to the owner and the admin.

|Id|Scenario Name|Test Type|Given|When|Then|Status|Fail Reason|
|-----|-----|-----|-----|-----|-----|-----|-----|
|BELL-1|The bell lists low stock, empty shelves first|🟦 unit_test|<ul><li>products of the active warehouse at or under the low-stock threshold</li></ul>|<ul><li>a manager opens the bell</li></ul>|<ul><li>empty shelves first in red, then low stock in amber</li><li>each opens its product</li></ul>|🟢 verified||
|BELL-2|Read per device, back to unread when stock drops|🟦 unit_test|<ul><li>the bell's items read on this device</li></ul>|<ul><li>a product's stock drops further</li></ul>|<ul><li>it comes back unread</li><li>read marks of products no longer listed are dropped</li></ul>|🟢 verified||
