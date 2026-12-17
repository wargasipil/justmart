# Hari pertama (a new shop's first day)

A shop with nothing in it yet: the lists say how to fill them instead of "change the search or filter". frontend_v2.

|Id|Scenario Name|Test Type|Given|When|Then|Status|Fail Reason|
|-----|-----|-----|-----|-----|-----|-----|-----|
|FIRSTDAY-1|A new shop's product list offers Impor and Tambah|🟫 e2e_test|<ul><li>owner; no products yet</li></ul>|<ul><li>open Produk</li></ul>|<ul><li>\"Belum ada produk\" with how to fill it, and the buttons Impor and Tambah Produk (a search or filter with no result still says to change it)</li></ul>|🟢 verified||
|FIRSTDAY-2|A new shop's customer list says how to start|🟫 e2e_test|<ul><li>owner; no customers yet</li></ul>|<ul><li>open Pelanggan</li></ul>|<ul><li>\"Belum ada pelanggan\" and \"Tambah pelanggan pertama…\" instead of \"Ubah pencarian atau filter\"</li></ul>|🟢 verified||
