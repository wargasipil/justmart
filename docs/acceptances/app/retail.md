# Retail shop (toko) wording and rules

A shop whose `config.yaml` says `business.type: retail` reads like a shop, not a pharmacy: no prescription marks,
no pharmacy examples, "kelompok" for a category group. Core texts are shop-neutral; the pharmacy pack puts its own
words over the few that differ (receipt examples, refund reason, CaLK and fixed-asset examples, the customer archive
note) and the glossary swaps kelompok ↔ golongan. The till never sells an expired lot in either type (rows POS-22..24).
frontend_v2.

|Id|Scenario Name|Test Type|Given|When|Then|Status|Fail Reason|
|-----|-----|-----|-----|-----|-----|-----|-----|
|RETAIL-1|No pharmacy word in a retail shop's texts|🟦 unit_test|<ul><li>every text key core and the retail pack refer to, resolved as a retail shop resolves them (retail glossary, nested texts), in id and en</li><li>an allow-list of keys only a pharmacy can see, each with its reason</li></ul>|<ul><li>scan them for resep, apoteker, apotek, obat, golongan, BPOM, pasien, dokter, farmasi, racikan, prescription, pharmacist, pharmacy, medicine, patient, doctor, drug</li></ul>|<ul><li>none outside the allow-list</li><li>every allow-list entry still matches a text (no stale entries)</li></ul>|🟢 verified||
|RETAIL-2|A category's prescription mark is not shown in retail|🟦 unit_test|<ul><li>a category marked \"Perlu resep\" with a note</li></ul>|<ul><li>the list works out its description in a pharmacy and in retail</li></ul>|<ul><li>pharmacy: \"Perlu resep · note\"</li><li>retail: the note only</li></ul>|🟢 verified||
|RETAIL-3|A retail shop's screens read like a shop|🟫 e2e_test|<ul><li>retail shop, owner</li><li>a category group marked \"Perlu resep\" in pharmacy days, a completed sale, a customer</li></ul>|<ul><li>open Kategori (list, detail, Ubah, Tambah), Pengaturan › Pencetakan, Refund, Arsipkan pelanggan, Tambah aset, CaLK › Ubah catatan umum; the category page on a phone</li></ul>|<ul><li>no Perlu resep switch, badge or fact row, \"Kelompok\" for a group, and saving keeps the stored mark</li><li>receipt examples \"TOKO ANDA\" / \"Terima kasih!\", refund \"Salah barang…\", archive \"penjualan lamanya tetap ada\", \"Lemari pendingin\", the Toko Maju CaLK example</li><li>no pharmacy word on the category pages; phone: no sideways scroll</li></ul>|🟢 verified||
|RETAIL-4|A pharmacy keeps its own words|🟫 e2e_test|<ul><li>pharmacy shop, owner</li></ul>|<ul><li>open Pengaturan › Pencetakan and Tambah kategori</li></ul>|<ul><li>receipt examples \"APOTEK SEHAT\" / \"semoga lekas sembuh\"</li><li>\"Golongan berisi sub-kategori\" and the Perlu resep switch</li></ul>|🟢 verified||
