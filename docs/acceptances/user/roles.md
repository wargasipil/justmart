# Roles per shop mode

Pharmacy and retail shops offer different roles and must not mix them. From `test-specification.md` › User.
UI names: OWNER = Pemilik, PHARMACIST = Admin, APOTEKER = Apoteker, CASHIER = Kasir.

|Id|Scenario Name|Test Type|Given|When|Then|Status|Fail Reason|
|-----|-----|-----|-----|-----|-----|-----|-----|
|ROLE-1|An Apoteker can be added in a pharmacy shop|🟦 unit_test|<ul><li>shop in pharmacy mode</li></ul>|<ul><li>the owner creates a user with role Apoteker</li></ul>|<ul><li>the user is created with role Apoteker</li></ul>|🟢 verified||
|ROLE-2|An Apoteker is refused in a retail shop|🟦 unit_test|<ul><li>shop in retail mode</li></ul>|<ul><li>the owner creates a user with role Apoteker</li></ul>|<ul><li>the request is refused and no user is created</li></ul>|🟢 verified||
|ROLE-3|Pemilik, Admin and Kasir can be added in a retail shop|🟦 unit_test|<ul><li>shop in retail mode</li></ul>|<ul><li>the owner creates a user for each of Pemilik, Admin, Kasir</li></ul>|<ul><li>each user is created with its role</li></ul>|🟢 verified||
|ROLE-4|The last active Pemilik cannot be switched off or demoted (v2.0.3)|🟦 unit_test|<ul><li>a shop with one active Pemilik</li></ul>|<ul><li>the owner deactivates themselves, then gives themselves the Kasir role; a second Pemilik is added (first inactive, then active)</li></ul>|<ul><li>both are refused with user.last_owner naming the Pemilik; nothing changes</li><li>an inactive second Pemilik does not count</li><li>with a second active Pemilik the first may step down, and then the second is the last</li></ul>|🟢 verified||
|ROLE-5|The users screen says why the last Pemilik stays|🟫 e2e_test|<ul><li>a shop with one Pemilik</li><li>desktop 1280 px; phone 390 px</li></ul>|<ul><li>the owner taps Nonaktifkan on themselves, then Ubah peran to Kasir; a second Pemilik is added</li></ul>|<ul><li>both show "... satu-satunya Pemilik yang aktif. Jadikan pengguna lain Pemilik dulu ..." and the owner stays an active Pemilik</li><li>with the second Pemilik the first can be switched off; the second (now the last) is refused, also on a phone</li></ul>|🟢 verified||
