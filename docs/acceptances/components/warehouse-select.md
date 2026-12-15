# Warehouse select

The one warehouse picker: TopBar, POS header and Transfers all mount `components/WarehouseSelect`.

|Id|Scenario Name|Test Type|Given|When|Then|Status|Fail Reason|
|-----|-----|-----|-----|-----|-----|-----|-----|
|WHSELECT-1|The warehouse select keeps a visible width at the TopBar size|🟧 component_test|<ul><li>4 warehouses</li><li>size sm, width 180px, as the TopBar mounts it</li></ul>|<ul><li>the select renders</li></ul>|<ul><li>its button is wider than 0 and shows the selected warehouse</li></ul>|🟢 verified||
