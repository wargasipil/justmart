package devshop

import (
	"fmt"

	authv1 "github.com/justmart/backend/gen/auth_iface/v1"
	customerv1 "github.com/justmart/backend/gen/customer_iface/v1"
	financev1 "github.com/justmart/backend/gen/finance_iface/v1"
	inventoryv1 "github.com/justmart/backend/gen/inventory_iface/v1"
	userv1 "github.com/justmart/backend/gen/user_iface/v1"
	"github.com/justmart/backend/internal/justdev"
)

// The restaurant dev shop (card R1): "Kedai Senja", a kedai kopi with food,
// seeded EMPTY of history -- a first-run shop with its menu, its bahan baku in
// stock, its people and its money accounts, and no sale yet. Restaurant trade
// (recipes, options, tables, the kitchen) arrives card by card from R2 on, and
// a seeded history would have to be rewritten each time.

type menuSpec struct {
	SKU, Name, Category, Unit string
	Price                     int64
}

type ingredientSpec struct {
	SKU, Name, Base string    // base = the recipe unit (g, ml, butir, pcs)
	Pack            *unitSpec // the unit it is bought in (kg, l, ...); nil = base only
	Cost            int64     // gross cost per BASE unit
	Stock           int64     // opening stock, base units
	Supplier        int       // index into restaurantSuppliers
}

// The floor and kitchen of Kedai Senja. Areas, tables and kitchen stations
// have no model yet (tables: card R7, stations: R8); the data lives here so
// those cards seed exactly this floor.
var restaurantFloor = struct {
	Areas []struct {
		Name   string
		Tables int
	}
	Stations []string
}{
	Areas: []struct {
		Name   string
		Tables int
	}{{"Dalam", 10}, {"Teras", 8}, {"Lantai 2", 6}},
	Stations: []string{"Dapur", "Bar"},
}

var restaurantCategories = []string{"Kopi", "Non-kopi", "Makanan", "Camilan", "Paket"}

var restaurantSuppliers = []supplierSpec{
	{"SUP-PASAR", "Pasar Induk Caringin (Bu Euis)", "0812-2233-4455", "Pasar Induk Caringin Blok C, Bandung", "BRI", "0011223344"},
	{"SUP-KOPI", "Roastery Priangan", "022-7301122", "Jl. Cikutra No. 88, Bandung", "BCA", "4370099112"},
	{"SUP-SEMBAKO", "Toko Sembako Sinar Jaya", "022-6031177", "Jl. Kopo No. 210, Bandung", "Mandiri", "1300099887766"},
}

var restaurantMenu = []menuSpec{
	{"MN-001", "Espresso", "Kopi", "gelas", 15000},
	{"MN-002", "Americano", "Kopi", "gelas", 18000},
	{"MN-003", "Kopi Susu Senja", "Kopi", "gelas", 22000},
	{"MN-004", "Cappuccino", "Kopi", "gelas", 25000},
	{"MN-005", "Caffe Latte", "Kopi", "gelas", 25000},
	{"MN-006", "Kopi Gula Aren", "Kopi", "gelas", 23000},
	{"MN-007", "V60 Manual Brew", "Kopi", "gelas", 28000},
	{"MN-008", "Kopi Tubruk", "Kopi", "gelas", 12000},
	{"MN-009", "Matcha Latte", "Non-kopi", "gelas", 26000},
	{"MN-010", "Cokelat Panas", "Non-kopi", "gelas", 22000},
	{"MN-011", "Teh Tarik", "Non-kopi", "gelas", 18000},
	{"MN-012", "Es Teh Manis", "Non-kopi", "gelas", 8000},
	{"MN-013", "Lemon Tea", "Non-kopi", "gelas", 15000},
	{"MN-014", "Jus Alpukat", "Non-kopi", "gelas", 20000},
	{"MN-015", "Nasi Goreng Kampung", "Makanan", "porsi", 32000},
	{"MN-016", "Mie Goreng Jawa", "Makanan", "porsi", 30000},
	{"MN-017", "Ayam Geprek", "Makanan", "porsi", 28000},
	{"MN-018", "Nasi Ayam Bakar", "Makanan", "porsi", 35000},
	{"MN-019", "Soto Ayam", "Makanan", "porsi", 27000},
	{"MN-020", "Nasi Rendang", "Makanan", "porsi", 38000},
	{"MN-021", "Spaghetti Aglio Olio", "Makanan", "porsi", 34000},
	{"MN-022", "Kentang Goreng", "Camilan", "porsi", 18000},
	{"MN-023", "Pisang Goreng Keju", "Camilan", "porsi", 17000},
	{"MN-024", "Roti Bakar Cokelat", "Camilan", "porsi", 20000},
	{"MN-025", "Tahu Cabai Garam", "Camilan", "porsi", 16000},
	{"MN-026", "Cireng Rujak", "Camilan", "porsi", 15000},
	{"MN-027", "Croissant Butter", "Camilan", "pcs", 22000},
	{"MN-028", "Paket Hemat Nasi Goreng + Es Teh", "Paket", "paket", 36000},
	{"MN-029", "Paket Ngopi Berdua", "Paket", "paket", 55000},
	{"MN-030", "Paket Sarapan Senja", "Paket", "paket", 40000},
}

var (
	kg = &unitSpec{Name: "kg", Factor: 1000}
	lt = &unitSpec{Name: "l", Factor: 1000}
)

var restaurantIngredients = []ingredientSpec{
	{"BB-001", "Kopi arabika (biji)", "g", kg, 210, 4200, 1},
	{"BB-002", "Kopi robusta (biji)", "g", kg, 140, 3000, 1},
	{"BB-003", "Susu UHT", "ml", lt, 19, 12000, 2},
	{"BB-004", "Susu kental manis", "g", kg, 32, 2000, 2},
	{"BB-005", "Gula aren cair", "ml", lt, 38, 2100, 1},
	{"BB-006", "Gula pasir", "g", kg, 16, 5000, 2},
	{"BB-007", "Bubuk matcha", "g", kg, 450, 500, 1},
	{"BB-008", "Bubuk cokelat", "g", kg, 120, 1200, 1},
	{"BB-009", "Teh hitam", "g", kg, 90, 800, 2},
	{"BB-010", "Lemon", "pcs", nil, 3000, 30, 0},
	{"BB-011", "Alpukat", "pcs", nil, 6000, 20, 0},
	{"BB-012", "Es batu", "g", kg, 2, 20000, 0},
	{"BB-013", "Beras", "g", kg, 14, 25000, 2},
	{"BB-014", "Telur ayam", "butir", nil, 2100, 180, 0},
	{"BB-015", "Ayam potong", "g", kg, 42, 8000, 0},
	{"BB-016", "Daging sapi", "g", kg, 140, 3000, 0},
	{"BB-017", "Mie telur", "g", kg, 30, 4000, 2},
	{"BB-018", "Spaghetti", "g", kg, 45, 2000, 2},
	{"BB-019", "Bawang merah", "g", kg, 48, 2500, 0},
	{"BB-020", "Bawang putih", "g", kg, 40, 2000, 0},
	{"BB-021", "Cabai rawit", "g", kg, 70, 1000, 0},
	{"BB-022", "Cabai merah", "g", kg, 55, 1500, 0},
	{"BB-023", "Kecap manis", "ml", lt, 22, 3000, 2},
	{"BB-024", "Minyak goreng", "ml", lt, 19, 8000, 2},
	{"BB-025", "Garam", "g", kg, 8, 2000, 2},
	{"BB-026", "Santan", "ml", lt, 30, 2000, 2},
	{"BB-027", "Bumbu rendang", "g", kg, 90, 1500, 0},
	{"BB-028", "Kentang beku", "g", kg, 35, 6000, 2},
	{"BB-029", "Pisang kepok", "pcs", nil, 1500, 60, 0},
	{"BB-030", "Keju cheddar", "g", kg, 120, 1500, 2},
	{"BB-031", "Roti tawar", "pcs", nil, 1200, 80, 2},
	{"BB-032", "Selai cokelat", "g", kg, 85, 1500, 2},
	{"BB-033", "Tahu putih", "pcs", nil, 800, 100, 0},
	{"BB-034", "Tepung tapioka", "g", kg, 14, 4000, 2},
	{"BB-035", "Croissant beku", "pcs", nil, 9000, 40, 2},
	{"BB-036", "Mentega", "g", kg, 110, 2000, 2},
	{"BB-037", "Daun bawang", "g", kg, 30, 500, 0},
	{"BB-038", "Kerupuk", "pcs", nil, 300, 150, 0},
	{"BB-039", "Gelas plastik + tutup", "pcs", nil, 900, 500, 2},
	{"BB-040", "Kotak makan kertas", "pcs", nil, 1300, 300, 2},
}

// restaurant seeds Kedai Senja over the API (the server already runs as a
// restaurant: the dev config says so). No history, no backdate.
func (s *seeder) restaurant(e *justdev.DevEnv) (err error) {
	defer func() {
		if r := recover(); r != nil {
			if se, ok := r.(seedErr); ok {
				err = se
				return
			}
			panic(r)
		}
	}()
	s.signIn()
	s.logf("[2/6] shop: restaurant, %q", "Kedai Senja")
	if err := SetBusinessType(s.ctx, s.owner, e, s.typ, "Kedai Senja"); err != nil {
		panic(seedErr{"SetBusinessType", err})
	}

	s.logf("[3/6] users: Admin, Kasir, two Pelayan, Dapur")
	for _, x := range []struct {
		role              authv1.Role
		label, name, mail string
	}{
		{authv1.Role_ROLE_PHARMACIST, "Admin (PHARMACIST)", "Admin Dev", "admin@dev.local"},
		{authv1.Role_ROLE_CASHIER, "Kasir (CASHIER)", "Kasir Dev", "kasir@dev.local"},
		{authv1.Role_ROLE_WAITER, "Pelayan (WAITER)", "Pelayan Dev", "pelayan@dev.local"},
		{authv1.Role_ROLE_WAITER, "Pelayan (WAITER)", "Pelayan Dua", "pelayan2@dev.local"},
		{authv1.Role_ROLE_KITCHEN, "Dapur (KITCHEN)", "Dapur Dev", "dapur@dev.local"},
	} {
		must(s.owner.Users.CreateUser(s.ctx, req(&userv1.CreateUserRequest{
			Email: x.mail, Name: x.name, Password: justdev.DevPassword, Role: x.role,
		})))("CreateUser " + x.mail)
		s.sum.Users = append(s.sum.Users, Login{Role: x.label, Name: x.name, Email: x.mail, Password: justdev.DevPassword, Warehouses: "Utama"})
	}
	for _, c := range []customerSpec{
		{"Rina Kurniasih", "0813-2101-4455", "Jl. Dago No. 12, Bandung"},
		{"PT Sinar Kreatif (langganan rapat)", "022-2501133", "Jl. Riau No. 40, Bandung"},
	} {
		must(s.owner.Customers.CreateCustomer(s.ctx, req(&customerv1.CreateCustomerRequest{Name: c.Name, Phone: c.Phone, Address: c.Address})))("CreateCustomer")
		s.sum.Customers++
	}

	s.logf("[4/6] menu: %d categories, %d dishes", len(restaurantCategories), len(restaurantMenu))
	cats := map[string]string{}
	for _, name := range restaurantCategories {
		r := must(s.owner.Categories.CreateCategory(s.ctx, req(&inventoryv1.CreateCategoryRequest{Name: name})))("CreateCategory " + name)
		cats[name] = r.GetCategory().GetId()
	}
	for _, m := range restaurantMenu {
		must(s.owner.Products.CreateProduct(s.ctx, req(&inventoryv1.CreateProductRequest{
			Sku: m.SKU, Name: m.Name, Unit: m.Unit, UnitPrice: m.Price, CategoryId: cats[m.Category],
			Kind: inventoryv1.ProductKind_PRODUCT_KIND_ITEM, ExpiryDefault: inventoryv1.ExpiryDefault_EXPIRY_DEFAULT_NONE,
		})))("CreateProduct " + m.SKU)
		s.sum.Products++
	}

	s.logf("[5/6] bahan baku: %d ingredients, received from %d suppliers", len(restaurantIngredients), len(restaurantSuppliers))
	for _, sp := range restaurantSuppliers {
		r := must(s.owner.Suppliers.CreateSupplier(s.ctx, req(&inventoryv1.CreateSupplierRequest{
			Code: sp.Code, Name: sp.Name, Phone: sp.Phone, Address: sp.Address,
			BankName: sp.Bank, BankAccountNumber: sp.Account, BankAccountHolder: sp.Name,
		})))("CreateSupplier " + sp.Code)
		s.supplierIDs = append(s.supplierIDs, r.GetSupplier().GetId())
	}
	s.sum.Suppliers = len(s.supplierIDs)
	bySupplier := map[int][]poLine{}
	for _, in := range restaurantIngredients {
		spec := productSpec{SKU: in.SKU, Name: in.Name, Base: in.Base, Cost: in.Cost, NoExpiry: true, Supplier: in.Supplier}
		var units []*inventoryv1.ProductUnitInput
		if in.Pack != nil {
			spec.Units = []unitSpec{*in.Pack}
			units = []*inventoryv1.ProductUnitInput{{Name: in.Pack.Name, Factor: in.Pack.Factor, Purchasable: true, SortOrder: 1, Active: true}}
		}
		r := must(s.owner.Products.CreateProduct(s.ctx, req(&inventoryv1.CreateProductRequest{
			Sku: in.SKU, Name: in.Name, Unit: in.Base, Units: units,
			Kind: inventoryv1.ProductKind_PRODUCT_KIND_INGREDIENT, ExpiryDefault: inventoryv1.ExpiryDefault_EXPIRY_DEFAULT_NONE,
		})))("CreateProduct " + in.SKU)
		pr := &product{spec: spec, id: r.GetProduct().GetId(), units: map[string]string{}}
		for _, u := range r.GetProduct().GetUnits() {
			pr.units[u.GetName()] = u.GetId()
			if u.GetIsBase() {
				pr.base = u.GetId()
			}
		}
		s.products = append(s.products, pr)
		bySupplier[in.Supplier] = append(bySupplier[in.Supplier], poLine{p: pr, qty: in.Stock})
	}
	s.sum.Products += len(restaurantIngredients)
	for sup := 0; sup < len(restaurantSuppliers); sup++ {
		lines := bySupplier[sup]
		recv := make([]int, len(lines))
		for i := range recv {
			recv[i] = i
		}
		s.order(s.owner, sup, lines, "Stok awal bahan baku", fmt.Sprintf("FKT-AWAL-%d", sup+1), true, recv, s.now)
		s.sum.PurchaseOrders["RECEIVED"]++
	}

	s.logf("[6/6] Kas & bank: Kas Kasir and QRIS as the takings accounts")
	mk := func(t financev1.AccountType, name, provider, number string, balance int64) string {
		r := must(s.owner.Finance.CreateAccount(s.ctx, req(&financev1.CreateAccountRequest{
			Type: t, Name: name, Provider: provider, AccountNumber: number, HolderName: "Kedai Senja", OpeningBalance: balance,
		})))("CreateAccount " + name)
		s.sum.Accounts++
		return r.GetAccount().GetId()
	}
	cash := mk(financev1.AccountType_ACCOUNT_TYPE_CASH, "Kas Kasir", "", "", 500_000)
	qris := mk(financev1.AccountType_ACCOUNT_TYPE_EWALLET, "QRIS", "QRIS BCA", "ID1020309988", 0)
	must(s.owner.Finance.SetWarehouseAccounts(s.ctx, req(&financev1.SetWarehouseAccountsRequest{
		WarehouseId: s.mainWH, CashAccountId: cash, NonCashAccountId: qris,
	})))("SetWarehouseAccounts")
	tables := 0
	for _, a := range restaurantFloor.Areas {
		tables += a.Tables
	}
	s.logf("  floor (seeded once tables/stations exist, cards R7/R8): %d areas, %d tables, stations %v",
		len(restaurantFloor.Areas), tables, restaurantFloor.Stations)
	return nil
}
