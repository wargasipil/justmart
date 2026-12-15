# Grosir (wholesale price tiers)

Rules for grosir tiers set on a product. From `test-specification.md` › inventory › Grosir. How the till uses
them is in [pos/pos.md](../pos/pos.md).

|Id|Scenario Name|Test Type|Given|When|Then|Status|Fail Reason|
|-----|-----|-----|-----|-----|-----|-----|-----|
|GROSIR-1|A tier applies only to lines of its own unit|🟦 unit_test|<ul><li>a product with a grosir ladder on its base unit (tablet) and a box unit (12 tablets) without one</li></ul>|<ul><li>the cashier adds 12 box (144 tablets) and 12 tablets to one cart</li></ul>|<ul><li>the box line keeps the box price: its tablets do not count toward the tablet tier</li><li>the tablet line gets its own tier price</li></ul>|🟢 verified||
|GROSIR-2|A tier priced at or above the normal price is never applied|🟦 unit_test|<ul><li>a product with a tier whose price is equal to or higher than the normal price</li></ul>|<ul><li>the cart line reaches the tier qty</li></ul>|<ul><li>the line keeps the normal price</li></ul>|🟢 verified||
|GROSIR-3|A tier with min qty below 2 is refused|🟦 unit_test|<ul><li>a product</li></ul>|<ul><li>the owner adds a tier with min qty 1</li></ul>|<ul><li>the tier is refused</li></ul>|🟢 verified||
