package main

import "fmt"

// The fixture shops: sample data copied from justdev's dev shop
// (internal/justdev/devshop/catalog.go); nothing depends on the exact values.

type unitSpec struct {
	Name   string
	Factor int64
	Price  int64 // sell price of one such unit
}

type tierSpec struct {
	Unit   string // "" = base unit
	MinQty int32
	Price  int64
}

type productSpec struct {
	SKU, Name, Base string
	Price, Cost     int64 // base unit sell price / gross cost
	Units           []unitSpec
	Tiers           []tierSpec
	Rx              bool // prescription required (pharmacy)
	NoExpiry        bool // goods that do not expire (no expiry field at receive)
	ExpiryDays      int  // lot expiry, days after arrival (0 = 400)
	Supplier        int  // index into the type's suppliers
	Weight          int  // how often it sells (1..5)
}

type supplierSpec struct{ Code, Name, Phone, Address, Bank, Account string }

type customerSpec struct{ Name, Phone, Address string }

type shopSpec struct {
	Title     string
	Makers    [][3]string // pabrik: code, name, address
	Suppliers []supplierSpec
	Products  []productSpec
	Customers []customerSpec
}

var retailShop = shopSpec{
	Title:  "Toko Sumber Rejeki",
	Makers: [][3]string{{"WGS", "PT Wings Surya", "Surabaya"}, {"IFD", "PT Indofood Sukses Makmur", "Jakarta"}},
	Suppliers: []supplierSpec{
		{"SNS-01", "PT Sinar Niaga Sejahtera", "022-7301188", "Jl. Soekarno Hatta No. 412, Bandung", "BCA", "4371022188"},
		{"BRK-02", "CV Berkah Grosir Utama", "022-6041920", "Jl. Kopo No. 118, Bandung", "Mandiri", "1300019922311"},
		{"ANM-03", "PT Anugerah Niaga Makmur", "021-5501234", "Jl. Raya Bekasi KM 21, Jakarta", "BRI", "002101000123308"},
	},
	Products: []productSpec{
		{SKU: "MI-001", Name: "Indomie Goreng 85 g", Base: "pcs", Price: 3_500, Cost: 2_850, Units: []unitSpec{{"dus", 40, 132_000}}, Tiers: []tierSpec{{"", 12, 3_300}, {"", 40, 3_100}}, ExpiryDays: 240, Supplier: 0, Weight: 5},
		{SKU: "MI-002", Name: "Mie Sedaap Soto 75 g", Base: "pcs", Price: 3_300, Cost: 2_700, Units: []unitSpec{{"dus", 40, 124_000}}, ExpiryDays: 220, Supplier: 0, Weight: 4},
		{SKU: "AQ-001", Name: "Aqua Botol 600 ml", Base: "botol", Price: 4_000, Cost: 3_300, Units: []unitSpec{{"dus", 24, 90_000}}, Tiers: []tierSpec{{"", 24, 3_700}}, ExpiryDays: 400, Supplier: 1, Weight: 5},
		{SKU: "TB-001", Name: "Teh Botol Sosro 350 ml", Base: "botol", Price: 5_000, Cost: 4_150, Units: []unitSpec{{"dus", 24, 112_000}}, ExpiryDays: 300, Supplier: 1, Weight: 3},
		{SKU: "MG-001", Name: "Minyak Goreng Bimoli 2 L", Base: "pouch", Price: 38_000, Cost: 34_500, Units: []unitSpec{{"dus", 6, 222_000}}, ExpiryDays: 330, Supplier: 2, Weight: 3},
		{SKU: "GP-001", Name: "Gula Pasir Gulaku 1 kg", Base: "pack", Price: 18_500, Cost: 16_400, Units: []unitSpec{{"dus", 12, 214_000}}, ExpiryDays: 500, Supplier: 2, Weight: 3},
		{SKU: "KP-001", Name: "Kopi Kapal Api Special 165 g", Base: "pack", Price: 12_500, Cost: 10_900, Units: []unitSpec{{"dus", 24, 288_000}}, Tiers: []tierSpec{{"", 24, 11_800}}, ExpiryDays: 280, Supplier: 0, Weight: 3},
		{SKU: "SU-001", Name: "Susu Ultra Milk Full Cream 1 L", Base: "kotak", Price: 19_000, Cost: 16_800, Units: []unitSpec{{"dus", 12, 220_000}}, ExpiryDays: 75, Supplier: 1, Weight: 2},
		{SKU: "SB-001", Name: "Sabun Lifebuoy Merah 110 g", Base: "pcs", Price: 4_500, Cost: 3_700, Units: []unitSpec{{"dus", 48, 205_000}}, Tiers: []tierSpec{{"", 12, 4_200}}, ExpiryDays: 600, Supplier: 2, Weight: 3},
		{SKU: "DT-001", Name: "Rinso Anti Noda 770 g", Base: "pack", Price: 24_000, Cost: 21_500, Units: []unitSpec{{"dus", 12, 276_000}}, ExpiryDays: 540, Supplier: 2, Weight: 2},
		{SKU: "SP-001", Name: "Sampo Sunsilk Black 170 ml", Base: "botol", Price: 22_000, Cost: 19_200, ExpiryDays: 450, Supplier: 2, Weight: 2},
		{SKU: "RT-001", Name: "Roti Tawar Sari Roti Jumbo", Base: "bungkus", Price: 17_000, Cost: 14_500, ExpiryDays: 70, Supplier: 1, Weight: 2},
		// Goods that do not expire: no expiry at receive (EXPIRY_DEFAULT_NONE).
		{SKU: "EM-001", Name: "Ember Plastik 10 L", Base: "pcs", Price: 25_000, Cost: 18_000, NoExpiry: true, Supplier: 2, Weight: 1},
		{SKU: "SP-002", Name: "Sapu Ijuk Gagang Kayu", Base: "pcs", Price: 30_000, Cost: 22_000, NoExpiry: true, Supplier: 2, Weight: 1},
		{SKU: "BT-001", Name: "Baterai ABC AA (isi 2)", Base: "pack", Price: 9_000, Cost: 7_200, Units: []unitSpec{{"box", 12, 102_000}}, NoExpiry: true, Supplier: 0, Weight: 2},
		{SKU: "KR-001", Name: "Korek Api Tokai", Base: "pcs", Price: 3_000, Cost: 2_100, Units: []unitSpec{{"slop", 50, 140_000}}, NoExpiry: true, Supplier: 0, Weight: 2},
	},
	Customers: []customerSpec{
		{"Warung Bu Yanti", "0812-2233-4455", "Jl. Cibaduyut No. 12"},
		{"Toko Rezeki Jaya", "0813-8877-6655", "Jl. Peta No. 88"},
		{"Ibu Siti Rahayu", "0857-1122-9090", "Perum Griya Asri Blok C2"},
		{"Pak Darmawan", "0821-4455-7788", "Jl. Holis No. 301"},
		{"Kantin SMPN 12", "022-5401122", "Jl. Dr. Setiabudhi No. 195"},
	},
}

var pharmacyShop = shopSpec{
	Title:  "Apotek Sehat Sentosa",
	Makers: [][3]string{{"KF", "PT Kimia Farma", "Bandung"}, {"KLB", "PT Kalbe Farma", "Bekasi"}},
	Suppliers: []supplierSpec{
		{"APL-01", "PT Anugrah Pharmindo Lestari", "022-7208811", "Jl. Gatot Subroto No. 88, Bandung", "BCA", "4371099001"},
		{"KFT-02", "PT Kimia Farma Trading & Distribution", "022-4203344", "Jl. Cihampelas No. 5, Bandung", "Mandiri", "1300022331100"},
		{"PPG-03", "PT Penta Valent", "021-4605566", "Jl. Pulogadung No. 12, Jakarta", "BNI", "0291188773"},
	},
	Products: []productSpec{
		{SKU: "PCT-500", Name: "Paracetamol 500 mg", Base: "tablet", Price: 500, Cost: 320, Units: []unitSpec{{"strip", 10, 4_500}, {"box", 100, 42_000}}, Tiers: []tierSpec{{"strip", 10, 4_200}}, ExpiryDays: 700, Supplier: 0, Weight: 5},
		{SKU: "AMX-500", Name: "Amoxicillin 500 mg", Base: "kapsul", Price: 1_200, Cost: 750, Units: []unitSpec{{"strip", 10, 11_000}, {"box", 100, 105_000}}, Rx: true, ExpiryDays: 540, Supplier: 1, Weight: 2},
		{SKU: "CTZ-010", Name: "Cetirizine 10 mg", Base: "tablet", Price: 1_000, Cost: 600, Units: []unitSpec{{"strip", 10, 9_000}}, Rx: true, ExpiryDays: 600, Supplier: 1, Weight: 1},
		{SKU: "CAP-025", Name: "Captopril 25 mg", Base: "tablet", Price: 600, Cost: 350, Units: []unitSpec{{"strip", 10, 5_500}}, Rx: true, ExpiryDays: 500, Supplier: 2, Weight: 1},
		{SKU: "BDX-001", Name: "Bodrex Tablet", Base: "tablet", Price: 1_000, Cost: 700, Units: []unitSpec{{"strip", 4, 3_800}, {"box", 40, 36_000}}, ExpiryDays: 650, Supplier: 0, Weight: 4},
		{SKU: "PRM-001", Name: "Promag Tablet", Base: "tablet", Price: 900, Cost: 620, Units: []unitSpec{{"strip", 12, 10_000}}, Tiers: []tierSpec{{"strip", 6, 9_500}}, ExpiryDays: 600, Supplier: 0, Weight: 3},
		{SKU: "ANG-001", Name: "Antangin JRG Sachet", Base: "sachet", Price: 4_000, Cost: 3_100, Units: []unitSpec{{"box", 12, 45_000}}, ExpiryDays: 480, Supplier: 2, Weight: 3},
		{SKU: "TLA-001", Name: "Tolak Angin Cair 15 ml", Base: "sachet", Price: 4_500, Cost: 3_500, Units: []unitSpec{{"box", 12, 51_000}}, ExpiryDays: 500, Supplier: 2, Weight: 3},
		{SKU: "OBH-100", Name: "OBH Combi Batuk Berdahak 100 ml", Base: "botol", Price: 21_000, Cost: 16_500, ExpiryDays: 420, Supplier: 1, Weight: 2},
		{SKU: "SNM-060", Name: "Sanmol Sirup 60 ml", Base: "botol", Price: 24_000, Cost: 18_900, ExpiryDays: 45, Supplier: 1, Weight: 2},
		{SKU: "VTC-IPI", Name: "Vitamin C IPI 50 tablet", Base: "botol", Price: 9_000, Cost: 6_800, ExpiryDays: 720, Supplier: 0, Weight: 3},
		{SKU: "BTD-030", Name: "Betadine Antiseptik 30 ml", Base: "botol", Price: 22_000, Cost: 17_200, ExpiryDays: 900, Supplier: 2, Weight: 2},
		{SKU: "MKP-060", Name: "Minyak Kayu Putih Cap Lang 60 ml", Base: "botol", Price: 26_000, Cost: 20_500, ExpiryDays: 1000, Supplier: 2, Weight: 2},
		{SKU: "HSP-001", Name: "Hansaplast Plester", Base: "pcs", Price: 500, Cost: 300, Units: []unitSpec{{"box", 100, 42_000}}, Tiers: []tierSpec{{"", 20, 450}}, ExpiryDays: 1000, Supplier: 0, Weight: 2},
		{SKU: "MSK-050", Name: "Masker Medis 3 Ply", Base: "pcs", Price: 1_000, Cost: 550, Units: []unitSpec{{"box", 50, 40_000}}, ExpiryDays: 1000, Supplier: 1, Weight: 3},
		// Goods that do not expire: no expiry at receive (EXPIRY_DEFAULT_NONE).
		{SKU: "TRM-001", Name: "Termometer Digital", Base: "pcs", Price: 35_000, Cost: 24_000, NoExpiry: true, Supplier: 0, Weight: 1},
		{SKU: "TSM-001", Name: "Tensimeter Digital Omron", Base: "pcs", Price: 650_000, Cost: 520_000, NoExpiry: true, Supplier: 2, Weight: 1},
	},
	Customers: []customerSpec{
		{"Bapak Hendra Wijaya", "0812-6655-1122", "Jl. Sukajadi No. 45"},
		{"Ibu Rina Marlina", "0813-2299-4411", "Komplek Setiabudi Regency B7"},
		{"Klinik Sehat Sentosa", "022-2034455", "Jl. Pasteur No. 21"},
		{"Ibu Dewi Lestari", "0857-7788-1100", "Jl. Cipaganti No. 90"},
		{"Bapak Agus Salim", "0821-3344-5566", "Jl. Dago No. 210"},
	},
}

// bigCatalog grows a catalog to n products for timing an upgrade (-size big):
// numbered copies of the real ones, every kind kept.
func bigCatalog(all []productSpec, n int) []productSpec {
	out := append([]productSpec{}, all...)
	for i := 0; len(out) < n; i++ {
		p := all[i%len(all)]
		p.SKU = fmt.Sprintf("%s-%04d", p.SKU, i)
		p.Name = fmt.Sprintf("%s #%d", p.Name, i)
		out = append(out, p)
	}
	return out
}
