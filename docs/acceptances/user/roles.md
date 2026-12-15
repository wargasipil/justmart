# Roles per shop mode

Pharmacy and retail shops offer different roles and must not mix them. From `test-specification.md` › User.
UI names: OWNER = Pemilik, PHARMACIST = Admin, APOTEKER = Apoteker, CASHIER = Kasir.

|Id|Scenario Name|Test Type|Given|When|Then|Status|Fail Reason|
|-----|-----|-----|-----|-----|-----|-----|-----|
|ROLE-1|An Apoteker can be added in a pharmacy shop|🟦 unit_test|<ul><li>shop in pharmacy mode</li></ul>|<ul><li>the owner creates a user with role Apoteker</li></ul>|<ul><li>the user is created with role Apoteker</li></ul>|🟢 verified||
|ROLE-2|An Apoteker is refused in a retail shop|🟦 unit_test|<ul><li>shop in retail mode</li></ul>|<ul><li>the owner creates a user with role Apoteker</li></ul>|<ul><li>the request is refused and no user is created</li></ul>|🟢 verified||
|ROLE-3|Pemilik, Admin and Kasir can be added in a retail shop|🟦 unit_test|<ul><li>shop in retail mode</li></ul>|<ul><li>the owner creates a user for each of Pemilik, Admin, Kasir</li></ul>|<ul><li>each user is created with its role</li></ul>|🟢 verified||
