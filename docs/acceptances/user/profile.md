# Profil saya

The signed-in user's own page in frontend_v2 (design D11, prof_1.png): Akun (photo, read-only name, email
and role), Preferensi (this device only: warehouse, language, appearance) and Keamanan (Ganti kata sandi,
Sesi masuk with Keluar dari semua). Every role has it.

|Id|Scenario Name|Test Type|Given|When|Then|Status|Fail Reason|
|-----|-----|-----|-----|-----|-----|-----|-----|
|PROF-1|Sesi masuk counts the devices signed in with the account|🟦 unit_test|<ul><li>the owner signed in on three devices</li></ul>|<ul><li>one device refreshes its session, another signs out</li></ul>|<ul><li>three devices while all are in (a refresh stays the same device)</li><li>two after the sign-out, and the signed-out token is not counted as this device</li></ul>|🟢 verified||
|PROF-2|Keluar dari semua signs out the other devices and keeps this one|🟦 unit_test|<ul><li>the owner signed in on three devices</li></ul>|<ul><li>Keluar dari semua from one of them</li></ul>|<ul><li>two devices are signed out and can no longer refresh</li><li>this device keeps working; one device is left</li></ul>|🟢 verified||
|PROF-3|The session actions need a signed-in user|🟦 unit_test|<ul><li>no signed-in user</li></ul>|<ul><li>ask for the sessions or for Keluar dari semua</li></ul>|<ul><li>both are refused as unauthenticated</li></ul>|🟢 verified||
|PROF-4|Ganti kata sandi ticks the new password's checks|🟦 unit_test|<ul><li>the password dialog</li></ul>|<ul><li>type a short one, one without numbers, the current one again, a repeat that differs</li></ul>|<ul><li>each check is ticked or not as typed</li><li>Simpan names the field that is wrong</li></ul>|🟢 verified||
|PROF-5|Gudang default picks the warehouse this device works in|🟦 unit_test|<ul><li>a user with two warehouses, one their default</li></ul>|<ul><li>the device has picked one, picked a warehouse the user lost, or picked none</li></ul>|<ul><li>the picked one, else the user's default, else the first</li></ul>|🟢 verified||
|PROF-6|Without a photo the profile shows initials|🟦 unit_test|<ul><li>a user with no photo</li></ul>|<ul><li>Profil saya opens</li></ul>|<ul><li>the first letters of the first two words of the name show</li></ul>|🟢 verified||
|PROF-7|A cashier uses Profil saya on a phone|🟫 e2e_test|<ul><li>role Kasir</li><li>phone 390 px</li><li>signed in on two devices</li></ul>|<ul><li>open Akun, change the photo, switch to Gelap, change the password, Keluar dari semua</li></ul>|<ul><li>name, email and role are read-only with the lock note</li><li>the photo and the theme change at once; the other device is signed out</li><li>the red Keluar sits at the bottom</li></ul>|🟢 verified||
