// Package devshop seeds `justdev seed`'s throwaway dev shop: a pharmacy or a
// retail shop with two months of history, built over the shop's own Connect API
// (so every row obeys the rules the app enforces) on the server's real object
// graph run in-process, then moved into the past with one direct pass over the
// database (CompleteSale and friends stamp `now`; an API-only shop would have
// its whole history at one instant). Same two-phase shape as
// release/seed-demo.mjs, in Go so it runs on SQLite and Postgres alike.
package devshop

import (
	"context"
	"errors"
	"fmt"
	"io"
	"log/slog"
	"math/rand"
	"net"
	"net/http"
	"os"
	"sort"
	"strings"
	"time"

	"connectrpc.com/connect"
	gormlogger "gorm.io/gorm/logger"

	authv1 "github.com/justmart/backend/gen/auth_iface/v1"
	customerv1 "github.com/justmart/backend/gen/customer_iface/v1"
	financev1 "github.com/justmart/backend/gen/finance_iface/v1"
	inventoryv1 "github.com/justmart/backend/gen/inventory_iface/v1"
	posv1 "github.com/justmart/backend/gen/pos_iface/v1"
	prescriptionv1 "github.com/justmart/backend/gen/prescription_iface/v1"
	purchasingv1 "github.com/justmart/backend/gen/purchasing_iface/v1"
	userv1 "github.com/justmart/backend/gen/user_iface/v1"
	warehousev1 "github.com/justmart/backend/gen/warehouse_iface/v1"
	"github.com/justmart/backend/internal/justdev"
	"github.com/justmart/backend/internal/model"
	"github.com/justmart/backend/internal/server"
	"github.com/justmart/backend/internal/service/common"
)

// Sizes.
const (
	SizeSmall = "small"
	SizeDemo  = "demo"
)

// HistoryDays is the trading window: two months of sales up to today.
const HistoryDays = 60

// Options configures Seed.
type Options struct {
	Env  *justdev.DevEnv
	Type string // justdev.TypePharmacy | TypeRetail
	Size string // SizeSmall | SizeDemo
	Out  io.Writer
	Seed int64 // PRNG seed (0 = fixed default: the same shop every time)
}

// Login is one seeded dev user.
type Login struct{ Role, Name, Email, Password, Warehouses string }

// Summary is what Seed made.
type Summary struct {
	Type, Size                     string
	Users                          []Login
	Products, Suppliers, Customers int
	Sales, CreditSales, Refunds    int
	PurchaseOrders                 map[string]int // status -> count
	Accounts                       int
	SkippedBaskets                 int // carts the shelf could not cover
	FirstDay                       time.Time
}

// Seed builds the dev shop into the dev database, which must be fresh (no
// product yet): `justdev reset` wipes it first.
func Seed(ctx context.Context, o Options) (sum *Summary, err error) {
	if o.Out == nil {
		o.Out = io.Discard
	}
	if o.Size == "" {
		o.Size = SizeSmall
	}
	if o.Size != SizeSmall && o.Size != SizeDemo {
		return nil, fmt.Errorf("unknown size %q (small|demo)", o.Size)
	}
	typ, err := justdev.ValidType(o.Type)
	if err != nil {
		return nil, err
	}
	e := o.Env
	e.State.Type = typ
	if err := e.Save(); err != nil {
		return nil, err
	}
	cfg := e.ConfigPath()
	if err := justdev.GuardDevConfig(e, cfg); err != nil {
		return nil, err
	}
	justdev.ScrubProcessEnv(cfg)
	// The server logs every request at Info; the seed makes thousands.
	prevLog := slog.Default()
	slog.SetDefault(slog.New(slog.NewTextHandler(os.Stderr, &slog.HandlerOptions{Level: slog.LevelWarn})))
	defer slog.SetDefault(prevLog)
	gormlogger.Default = gormlogger.Default.LogMode(gormlogger.Silent)

	app, cleanup, err := server.InitApp(server.ConfigPath(cfg), "justdev-seed", server.SPAHandler(http.NotFoundHandler()), nil, nil)
	if err != nil {
		return nil, fmt.Errorf("open the dev shop: %w", err)
	}
	defer cleanup()

	var n int64
	if err := app.DB.WithContext(ctx).Model(&model.Product{}).Count(&n).Error; err != nil {
		return nil, err
	}
	if n > 0 {
		return nil, fmt.Errorf("the dev database already holds %d products: run `justdev reset` for a fresh shop", n)
	}

	// The seed server is not a shop: its automatic daily backup would run at
	// once (and on Postgres start downloading pg_dump). Off while seeding, the
	// shop's own schedule put back afterwards.
	sched, err := common.GetBackupSchedule(ctx, app.DB)
	if err != nil {
		return nil, err
	}
	if err := common.SetBackupSchedule(ctx, app.DB, common.BackupSchedule{Enabled: false, Time: sched.Time, KeepDays: sched.KeepDays}); err != nil {
		return nil, err
	}
	defer func() {
		if rerr := common.SetBackupSchedule(context.Background(), app.DB, sched); rerr != nil && err == nil {
			err = rerr
		}
	}()

	srvCtx, stop := context.WithCancel(ctx)
	defer stop()
	if err := app.Boot(srvCtx); err != nil {
		return nil, fmt.Errorf("boot: %w", err)
	}
	ln, err := net.Listen("tcp", "127.0.0.1:0")
	if err != nil {
		return nil, err
	}
	done := make(chan error, 1)
	go func() { done <- app.RunListener(srvCtx, ln) }()
	stopServer := func() error {
		stop()
		select {
		case err := <-done:
			return err
		case <-time.After(60 * time.Second):
			return errors.New("the seed server did not stop within 60s")
		}
	}

	s := &seeder{
		ctx: ctx, out: o.Out, base: "http://" + ln.Addr().String(), typ: typ, size: o.Size,
		rnd: rand.New(rand.NewSource(seedOr(o.Seed))), now: time.Now(),
		sum: &Summary{Type: typ, Size: o.Size, PurchaseOrders: map[string]int{}},
	}
	// A restaurant is an EMPTY first-run shop (no history, nothing to move
	// into the past): its own path, then the same drain + stop.
	if typ == justdev.TypeRestaurant {
		if perr := s.restaurant(e); perr != nil {
			_ = stopServer()
			return nil, perr
		}
		if err := waitOutbox(ctx, app.DB, 3*time.Minute); err != nil {
			_ = stopServer()
			return nil, err
		}
		if err := stopServer(); err != nil {
			return nil, err
		}
		s.sum.FirstDay = s.day(0)
		return s.sum, nil
	}
	s.spec = retailShop
	if typ == justdev.TypePharmacy {
		s.spec = pharmacyShop
	}
	if o.Size == SizeSmall {
		s.spec.Products = smallCatalog(s.spec.Products)
	}

	if perr := s.run(e); perr != nil {
		_ = stopServer()
		return nil, perr
	}

	fmt.Fprintln(o.Out, "  waiting for the event bus to apply every event (Keuangan, reports)")
	if err := waitOutbox(ctx, app.DB, 3*time.Minute); err != nil {
		_ = stopServer()
		return nil, err
	}
	if err := stopServer(); err != nil {
		return nil, err
	}

	fmt.Fprintf(o.Out, "[backdate] moving %d sales, %d orders into the last %d days\n", len(s.sales), len(s.orders), HistoryDays)
	if err := backdate(ctx, app.DB, s); err != nil {
		return nil, fmt.Errorf("backdate: %w", err)
	}
	if err := rebuildReports(ctx, app.DB); err != nil {
		return nil, fmt.Errorf("rebuild reports: %w", err)
	}
	s.sum.FirstDay = s.day(-HistoryDays + 1)
	return s.sum, nil
}

func seedOr(v int64) int64 {
	if v == 0 {
		return 20261216
	}
	return v
}

// smallCatalog keeps a representative subset: the first products of each
// kind (multi-unit, grosir, Rx, no-expiry) so every screen still has its case.
func smallCatalog(all []productSpec) []productSpec {
	var out []productSpec
	var rx, noexp, plain int
	for _, p := range all {
		switch {
		case p.Rx && rx < 1:
			rx++
		case p.NoExpiry && noexp < 2:
			noexp++
		case !p.Rx && !p.NoExpiry && plain < 7:
			plain++
		default:
			continue
		}
		out = append(out, p)
	}
	return out
}

// ---------------------------------------------------------------------------

type product struct {
	spec  productSpec
	id    string
	base  string            // base unit id
	units map[string]string // unit name -> id
	supID string
}

type saleRec struct {
	id        string
	target    time.Time // when it happened
	credit    bool
	refundAt  time.Time // zero = not refunded
	payAt     time.Time // zero = no payment received later
	dueInDays int
}

type orderRec struct {
	id      string
	created time.Time
	arrival time.Time // zero = nothing received
}

type seeder struct {
	ctx  context.Context
	out  io.Writer
	base string
	typ  string
	size string
	rnd  *rand.Rand
	now  time.Time
	spec shopSpec
	sum  *Summary

	owner    *api
	ownerWH2 *api
	sellers  []*api // MAIN tills
	sellerB  *api   // the branch till (warehouse 2)
	ownerID  string

	mainWH, branchWH string
	products         []*product
	supplierIDs      []string
	customerIDs      []string
	accounts         map[string]string // key -> id
	expenseCats      map[string]string // name -> id

	sales    []*saleRec
	orders   []*orderRec
	transfer *orderRec // the one stock transfer (created = when)
}

func (s *seeder) logf(format string, a ...any) { fmt.Fprintf(s.out, format+"\n", a...) }

// day is local midnight of today+off.
func (s *seeder) day(off int) time.Time {
	y, m, d := s.now.Date()
	return time.Date(y, m, d+off, 0, 0, 0, 0, time.Local)
}

func (s *seeder) at(off, hour, minute int) time.Time {
	return s.day(off).Add(time.Duration(hour)*time.Hour + time.Duration(minute)*time.Minute)
}

func (s *seeder) between(lo, hi int) int { return lo + s.rnd.Intn(hi-lo+1) }

func (s *seeder) run(e *justdev.DevEnv) (err error) {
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
	s.shop(e)
	s.people()
	s.catalog()
	s.money()
	s.stock()
	s.trade()
	s.rx()
	s.laterOrders()
	s.expenses()
	return nil
}

func (s *seeder) signIn() {
	s.logf("[1/9] signing in as %s", justdev.DevOwnerEmail)
	anon := newAPI(s.base, "", "")
	r := must(anon.Auth.Login(s.ctx, req(&userv1.LoginRequest{Email: justdev.DevOwnerEmail, Password: justdev.DevPassword})))("Login")
	s.owner = newAPI(s.base, r.GetAccessToken(), "")
	me := must(s.owner.Auth.Me(s.ctx, req(&userv1.MeRequest{})))("Me")
	s.ownerID = me.GetUser().GetId()
	ws := must(s.owner.Warehouses.ListUserWarehouses(s.ctx, req(&warehousev1.ListUserWarehousesRequest{Limit: 1000})))("ListUserWarehouses")
	for _, m := range ws.GetMemberships() {
		if m.GetIsDefault() {
			s.mainWH = m.GetWarehouseId()
		}
	}
	if s.mainWH == "" {
		panic(seedErr{"ListUserWarehouses", errors.New("the owner has no default warehouse")})
	}
	s.owner = newAPI(s.base, r.GetAccessToken(), s.mainWH)
	s.sum.Users = append(s.sum.Users, Login{Role: "Pemilik (OWNER)", Name: "Owner", Email: justdev.DevOwnerEmail, Password: justdev.DevPassword, Warehouses: "all"})
}

// shop records the business type (dev config only; the server already runs as
// it), sets the shop title and adds the branch.
func (s *seeder) shop(e *justdev.DevEnv) {
	s.logf("[2/9] shop: %s, a second warehouse", s.typ)
	if err := SetBusinessType(s.ctx, s.owner, e, s.typ, s.spec.Title); err != nil {
		panic(seedErr{"SetBusinessType", err})
	}
	w := must(s.owner.Warehouses.CreateWarehouse(s.ctx, req(&warehousev1.CreateWarehouseRequest{
		Code: "CBG-02", Name: "Cabang Cimahi", Address: "Jl. Raya Cibabat No. 45, Cimahi", Phone: "022-6652100",
	})))("CreateWarehouse")
	s.branchWH = w.GetWarehouse().GetId()
	// The owner reaches every warehouse; grant the branch so the picker shows it.
	_, _ = s.owner.Warehouses.GrantWarehouseAccess(s.ctx, req(&warehousev1.GrantWarehouseAccessRequest{UserId: s.ownerID, WarehouseId: s.branchWH}))
	s.ownerWH2 = newAPI(s.base, bearerOf(s.owner), s.branchWH)
}

// people: the dev users for every role of the type, and customers.
func (s *seeder) people() {
	s.logf("[3/9] users and customers")
	type u struct {
		role              authv1.Role
		label, name, mail string
		branch            bool
	}
	users := []u{
		{authv1.Role_ROLE_PHARMACIST, "Admin (PHARMACIST)", "Admin Dev", "admin@dev.local", true},
		{authv1.Role_ROLE_CASHIER, "Kasir (CASHIER)", "Kasir Dev", "kasir@dev.local", false},
		{authv1.Role_ROLE_CASHIER, "Kasir cabang (CASHIER)", "Kasir Cabang", "kasir2@dev.local", true},
	}
	if s.typ == justdev.TypePharmacy {
		users = append(users, u{authv1.Role_ROLE_APOTEKER, "Apoteker (APOTEKER)", "Apoteker Dev", "apoteker@dev.local", false})
	}
	for _, x := range users {
		r := must(s.owner.Users.CreateUser(s.ctx, req(&userv1.CreateUserRequest{
			Email: x.mail, Name: x.name, Password: justdev.DevPassword, Role: x.role,
		})))("CreateUser " + x.mail)
		whs := "Utama"
		if x.branch {
			must(s.owner.Warehouses.GrantWarehouseAccess(s.ctx, req(&warehousev1.GrantWarehouseAccessRequest{
				UserId: r.GetUser().GetId(), WarehouseId: s.branchWH,
			})))("GrantWarehouseAccess")
			whs = "Utama + Cabang Cimahi"
		}
		tok := must(newAPI(s.base, "", "").Auth.Login(s.ctx, req(&userv1.LoginRequest{Email: x.mail, Password: justdev.DevPassword})))("Login " + x.mail)
		switch {
		case x.mail == "kasir2@dev.local":
			s.sellerB = newAPI(s.base, tok.GetAccessToken(), s.branchWH)
		default:
			s.sellers = append(s.sellers, newAPI(s.base, tok.GetAccessToken(), s.mainWH))
		}
		s.sum.Users = append(s.sum.Users, Login{Role: x.label, Name: x.name, Email: x.mail, Password: justdev.DevPassword, Warehouses: whs})
	}
	for _, c := range s.spec.Customers {
		r := must(s.owner.Customers.CreateCustomer(s.ctx, req(&customerv1.CreateCustomerRequest{Name: c.Name, Phone: c.Phone, Address: c.Address})))("CreateCustomer")
		s.customerIDs = append(s.customerIDs, r.GetCustomer().GetId())
	}
	s.sum.Customers = len(s.customerIDs)
}

func (s *seeder) catalog() {
	s.logf("[4/9] suppliers, %d products, grosir tiers", len(s.spec.Products))
	for _, sp := range s.spec.Suppliers {
		r := must(s.owner.Suppliers.CreateSupplier(s.ctx, req(&inventoryv1.CreateSupplierRequest{
			Code: sp.Code, Name: sp.Name, Phone: sp.Phone, Address: sp.Address,
			BankName: sp.Bank, BankAccountNumber: sp.Account, BankAccountHolder: sp.Name,
		})))("CreateSupplier " + sp.Code)
		s.supplierIDs = append(s.supplierIDs, r.GetSupplier().GetId())
	}
	s.sum.Suppliers = len(s.supplierIDs)
	for _, p := range s.spec.Products {
		var units []*inventoryv1.ProductUnitInput
		for i, u := range p.Units {
			units = append(units, &inventoryv1.ProductUnitInput{Name: u.Name, Factor: u.Factor, SellPrice: u.Price,
				Sellable: true, Purchasable: true, SortOrder: int32(i + 1), Active: true})
		}
		exp := inventoryv1.ExpiryDefault_EXPIRY_DEFAULT_MANUAL
		if p.NoExpiry {
			exp = inventoryv1.ExpiryDefault_EXPIRY_DEFAULT_NONE
		}
		r := must(s.owner.Products.CreateProduct(s.ctx, req(&inventoryv1.CreateProductRequest{
			Sku: p.SKU, Name: p.Name, Unit: p.Base, UnitPrice: p.Price, PrescriptionRequired: p.Rx,
			Units: units, ExpiryDefault: exp,
		})))("CreateProduct " + p.SKU)
		pr := &product{spec: p, id: r.GetProduct().GetId(), units: map[string]string{}, supID: s.supplierIDs[p.Supplier]}
		for _, u := range r.GetProduct().GetUnits() {
			pr.units[u.GetName()] = u.GetId()
			if u.GetIsBase() {
				pr.base = u.GetId()
			}
		}
		for _, t := range p.Tiers {
			unit := pr.base
			if t.Unit != "" {
				unit = pr.units[t.Unit]
			}
			must(s.owner.Tiers.CreateProductPriceTier(s.ctx, req(&inventoryv1.CreateProductPriceTierRequest{
				ProductId: pr.id, ProductUnitId: unit, MinQty: t.MinQty, Price: t.Price,
			})))("CreateProductPriceTier " + p.SKU)
		}
		s.products = append(s.products, pr)
	}
	s.sum.Products = len(s.products)
}

// money: Kas & bank accounts (back-dated opening balances) and the warehouses'
// takings accounts, before any sale so every sale posts.
func (s *seeder) money() {
	s.logf("[5/9] Kas & bank accounts")
	open := s.at(-HistoryDays-5, 8, 0).Unix()
	mk := func(key string, t financev1.AccountType, name, provider, number string, balance int64) {
		r := must(s.owner.Finance.CreateAccount(s.ctx, req(&financev1.CreateAccountRequest{
			Type: t, Name: name, Provider: provider, AccountNumber: number, HolderName: s.spec.Title,
			OpeningBalance: balance, OpeningOn: open,
		})))("CreateAccount " + name)
		if s.accounts == nil {
			s.accounts = map[string]string{}
		}
		s.accounts[key] = r.GetAccount().GetId()
	}
	mk("cash", financev1.AccountType_ACCOUNT_TYPE_CASH, "Kas Toko", "", "", 2_000_000)
	mk("cash2", financev1.AccountType_ACCOUNT_TYPE_CASH, "Kas Cabang", "", "", 500_000)
	mk("bank", financev1.AccountType_ACCOUNT_TYPE_BANK, "Bank BCA", "BCA", "4371188990", 30_000_000)
	mk("qris", financev1.AccountType_ACCOUNT_TYPE_EWALLET, "QRIS", "QRIS BCA", "ID1020301122", 0)
	s.sum.Accounts = len(s.accounts)
	must(s.owner.Finance.SetWarehouseAccounts(s.ctx, req(&financev1.SetWarehouseAccountsRequest{
		WarehouseId: s.mainWH, CashAccountId: s.accounts["cash"], NonCashAccountId: s.accounts["qris"],
	})))("SetWarehouseAccounts main")
	must(s.owner.Finance.SetWarehouseAccounts(s.ctx, req(&financev1.SetWarehouseAccountsRequest{
		WarehouseId: s.branchWH, CashAccountId: s.accounts["cash2"], NonCashAccountId: s.accounts["qris"],
	})))("SetWarehouseAccounts branch")
	cats := must(s.owner.Finance.ListFinanceCategories(s.ctx, req(&financev1.ListFinanceCategoriesRequest{
		Limit: 1000, Kind: financev1.CategoryKind_CATEGORY_KIND_EXPENSE,
	})))("ListFinanceCategories")
	s.expenseCats = map[string]string{}
	for _, c := range cats.GetCategories() {
		s.expenseCats[c.GetName()] = c.GetId()
	}
}

// stockQty is how many base units of p arrive in the opening restock: about
// two months of its expected sales, so the shelf lasts with a few running low.
func (s *seeder) stockQty(p productSpec) int64 {
	perDay := 3.0
	if s.size == SizeDemo {
		perDay = 7.0
	}
	totalW := 0
	for _, x := range s.products {
		if !x.spec.Rx {
			totalW += x.spec.Weight
		}
	}
	if totalW == 0 {
		totalW = 1
	}
	lines := perDay * HistoryDays * 2.2 * float64(p.Weight) / float64(totalW)
	q := int64(lines*8) + 40
	if p.Rx {
		q = 60
	}
	if p.Price > 200_000 {
		q = 8
	}
	return q
}

// order creates (and optionally sends + receives) one restock order.
type poLine struct {
	p    *product
	qty  int64 // base units
	unit string
}

func (s *seeder) order(c *api, supplier int, lines []poLine, note, invoice string, send bool, receive []int, expiryFrom time.Time) (*purchasingv1.PurchaseOrder, string) {
	var items []*purchasingv1.PurchaseOrderItemInput
	packs := make([]int32, len(lines))
	for li, l := range lines {
		unitID, factor := l.p.base, int64(1)
		for _, u := range l.p.spec.Units {
			if (l.unit == "" && l.qty%u.Factor == 0 && u.Factor > factor) || u.Name == l.unit {
				unitID, factor = l.p.units[u.Name], u.Factor
			}
		}
		packs[li] = int32(l.qty / factor)
		items = append(items, &purchasingv1.PurchaseOrderItemInput{
			ProductId: l.p.id, OrderedQty: int32(l.qty / factor), ProductUnitId: unitID, PackCostPrice: l.p.spec.Cost * factor,
		})
	}
	po := must(c.POs.CreatePurchaseOrder(s.ctx, req(&purchasingv1.CreatePurchaseOrderRequest{
		SupplierId: s.supplierIDs[supplier], Items: items, Note: note, InvoiceNo: invoice,
		PpnEnabled: supplier == 2, PpnRate: 11,
	})))("CreatePurchaseOrder").GetOrder()
	if !send {
		return po, ""
	}
	must(c.POs.SendPurchaseOrder(s.ctx, req(&purchasingv1.SendPurchaseOrderRequest{Id: po.GetId()})))("SendPurchaseOrder")
	if len(receive) == 0 {
		return po, ""
	}
	var rl []*purchasingv1.ReceiveLineInput
	for _, i := range receive {
		it := po.GetItems()[i]
		l := lines[i]
		in := &purchasingv1.ReceiveLineInput{
			PurchaseOrderItemId: it.GetId(), Qty: packs[i],
			BatchNumber: fmt.Sprintf("B%s-%03d", expiryFrom.Format("0601"), s.rnd.Intn(1000)),
		}
		if l.p.spec.NoExpiry {
			in.ExpirySource = inventoryv1.ExpirySource_EXPIRY_SOURCE_NONE
		} else {
			days := l.p.spec.ExpiryDays
			if days == 0 {
				days = 400
			}
			in.ExpiryDate = s.now.AddDate(0, 0, days).Format("2006-01-02") // from today: the API refuses a past expiry
		}
		rl = append(rl, in)
	}
	rc := must(c.Receipts.CreateReceipt(s.ctx, req(&purchasingv1.CreateReceiptRequest{
		PurchaseOrderId: po.GetId(), InvoiceNo: invoice, Lines: rl,
	})))("CreateReceipt")
	return po, rc.GetReceipt().GetId()
}

// stock: the opening restock (one order per supplier, all received, dated
// before the trading window), the branch's own delivery, one transfer.
func (s *seeder) stock() {
	s.logf("[6/9] opening restock (orders received before the window), branch stock, a transfer")
	arrival := s.at(-HistoryDays-2, 9, 30)
	bySup := map[int][]poLine{}
	for _, p := range s.products {
		bySup[p.spec.Supplier] = append(bySup[p.spec.Supplier], poLine{p: p, qty: s.packRound(p, s.stockQty(p.spec))})
	}
	sups := make([]int, 0, len(bySup))
	for k := range bySup {
		sups = append(sups, k)
	}
	sort.Ints(sups)
	for _, sup := range sups {
		lines := bySup[sup]
		all := make([]int, len(lines))
		for i := range all {
			all[i] = i
		}
		po, _ := s.order(s.owner, sup, lines, "Restok awal", fmt.Sprintf("FK/%s/%s/01", s.spec.Suppliers[sup].Code, arrival.Format("0601")), true, all, arrival)
		s.orders = append(s.orders, &orderRec{id: po.GetId(), created: arrival.Add(-20 * time.Hour), arrival: arrival})
		// Supplier 0 paid in full (-> CLOSED), supplier 1 half (stays
		// RECEIVED), the rest unpaid: the supplier ledger has all three.
		total := po.GetOrderedTotal()
		paid := int64(0)
		switch sup {
		case 0:
			paid = total
		case 1:
			paid = total / 2
		}
		if paid > 0 {
			must(s.owner.Payments.PayPurchase(s.ctx, req(&purchasingv1.PayPurchaseRequest{
				PurchaseOrderId: po.GetId(), Amount: paid, AccountId: s.accounts["bank"],
				PaidOn: arrival.AddDate(0, 0, 5).Unix(), Note: "Transfer BCA",
			})))("PayPurchase")
		}
	}

	// The branch's own delivery, received there (X-Warehouse-Id = branch).
	branchArrival := s.at(-HistoryDays+20, 10, 0)
	var lines []poLine
	for _, p := range s.products {
		if p.spec.Supplier == 0 && !p.spec.Rx {
			lines = append(lines, poLine{p: p, qty: s.packRound(p, s.stockQty(p.spec)/3+10)})
		}
	}
	if len(lines) > 0 {
		all := make([]int, len(lines))
		for i := range all {
			all[i] = i
		}
		po, _ := s.order(s.ownerWH2, 0, lines, "Kiriman untuk cabang", "FK/CBG/"+branchArrival.Format("0601")+"/01", true, all, branchArrival)
		s.orders = append(s.orders, &orderRec{id: po.GetId(), created: branchArrival.Add(-24 * time.Hour), arrival: branchArrival})
	}

	// One transfer MAIN -> branch of a product the branch did not get above.
	for _, p := range s.products {
		if p.spec.Supplier == 0 || p.spec.Rx {
			continue
		}
		bs := must(s.owner.Batches.ListBatches(s.ctx, req(&inventoryv1.ListBatchesRequest{ProductId: p.id, OnlyInStock: true, Limit: 5})))("ListBatches")
		if len(bs.GetBatches()) == 0 {
			continue
		}
		t := must(s.owner.Transfers.CreateTransfer(s.ctx, req(&warehousev1.CreateTransferRequest{
			FromWarehouseId: s.mainWH, ToWarehouseId: s.branchWH, Note: "Isi stok cabang",
			Lines: []*warehousev1.CreateTransferLineInput{{BatchId: bs.GetBatches()[0].GetId(), Qty: 24}},
		})))("CreateTransfer")
		s.transfer = &orderRec{id: t.GetTransfer().GetId(), created: s.at(-31, 14, 0)}
		break
	}
}

// packRound rounds q up to the product's largest unit that is a sensible
// purchase pack (so orders read "12 dus", not "473 pcs").
func (s *seeder) packRound(p *product, q int64) int64 {
	f := int64(1)
	for _, u := range p.spec.Units {
		if u.Factor > f && u.Factor <= q {
			f = u.Factor
		}
	}
	return ((q + f - 1) / f) * f
}

// trade: two months of sales. Created now, given their place in time by the
// backdate pass (target).
func (s *seeder) trade() {
	perDay := 3
	if s.size == SizeDemo {
		perDay = 7
	}
	s.logf("[7/9] %d days of sales (~%d a day), Tempo, refunds", HistoryDays, perDay)
	var sellable []*product
	for _, p := range s.products {
		if !p.spec.Rx {
			sellable = append(sellable, p)
		}
	}
	weighted := func(ps []*product) func() *product {
		sum := 0
		for _, p := range ps {
			sum += p.spec.Weight
		}
		return func() *product {
			x := s.rnd.Intn(sum)
			for _, p := range ps {
				if x < p.spec.Weight {
					return p
				}
				x -= p.spec.Weight
			}
			return ps[0]
		}
	}
	pick := weighted(sellable)
	// The branch sells what it stocks: its own delivery (supplier 0's goods).
	var branchGoods []*product
	for _, p := range sellable {
		if p.spec.Supplier == 0 {
			branchGoods = append(branchGoods, p)
		}
	}
	pickBranch := pick
	if len(branchGoods) > 0 {
		pickBranch = weighted(branchGoods)
	}

	for off := -HistoryDays + 1; off <= 0; off++ {
		dow := s.day(off).Weekday()
		w := 1.0
		switch dow {
		case time.Saturday, time.Sunday:
			w = 1.45
		case time.Friday:
			w = 1.2
		}
		count := int(float64(perDay)*w+0.5) + s.rnd.Intn(3) - 1
		lastHour := 20
		if off == 0 {
			lastHour = min(20, s.now.Hour()-1)
			if lastHour < 9 {
				continue
			}
			count = max(1, count*(lastHour-9)/11)
		}
		for i := 0; i < count; i++ {
			hour := 9 + (lastHour-9)*i/max(1, count)
			target := s.at(off, hour, s.rnd.Intn(60))
			branch := off >= -30 && s.sellerB != nil && s.rnd.Float64() < 0.25
			till := s.sellers[s.rnd.Intn(len(s.sellers))]
			if s.rnd.Float64() < 0.2 {
				till = s.owner
			}
			p := pick
			if branch {
				till, p = s.sellerB, pickBranch
			}
			s.sell(till, p, target, off)
		}
	}
	s.logf("  %d sales (%d Tempo, %d refunded), %d carts the shelf could not cover", s.sum.Sales, s.sum.CreditSales, s.sum.Refunds, s.sum.SkippedBaskets)

	// Customers paying their Tempo sales later.
	for _, r := range s.sales {
		if !r.credit || r.refundAt != (time.Time{}) {
			continue
		}
		age := int(s.now.Sub(r.target).Hours() / 24)
		var payAt time.Time
		var part float64
		switch x := s.rnd.Float64(); {
		case age > 20 && x < 0.65:
			payAt, part = r.target.AddDate(0, 0, s.between(5, 14)), 1
		case age > 20 && x < 0.80:
			payAt, part = r.target.AddDate(0, 0, s.between(3, 9)), 0.5
		case age > 4 && x < 0.30:
			payAt, part = r.target.AddDate(0, 0, 3), 0.5
		default:
			continue
		}
		if payAt.After(s.now.Add(-time.Hour)) {
			continue
		}
		sale := must(s.owner.Sales.GetSale(s.ctx, req(&posv1.GetSaleRequest{Id: r.id})))("GetSale").GetSale()
		amt := sale.GetOutstanding()
		if part < 1 {
			amt = roundTo(int64(float64(amt)*part), 1000)
		}
		if amt <= 0 {
			continue
		}
		must(s.owner.Sales.ReceiveSalePayment(s.ctx, req(&posv1.ReceiveSalePaymentRequest{
			SaleId: r.id, Amount: amt, PaymentSource: posv1.PaymentSource_PAYMENT_SOURCE_CASH, Note: "Bayar tempo",
		})))("ReceiveSalePayment")
		r.payAt = payAt
	}
}

func roundTo(v, step int64) int64 { return (v / step) * step }

func (s *seeder) sell(till *api, pick func() *product, target time.Time, off int) {
	sale := must(till.Sales.StartSale(s.ctx, req(&posv1.StartSaleRequest{})))("StartSale").GetSale()
	used := map[string]bool{}
	for l, n := 0, s.between(1, 4); l < n; l++ {
		p := pick()
		if used[p.id] {
			continue
		}
		used[p.id] = true
		unit, qty := p.base, int32(s.between(1, 4))
		switch x := s.rnd.Float64(); {
		case len(p.spec.Units) > 0 && x < 0.07:
			u := p.spec.Units[0] // a whole strip / dus
			unit, qty = p.units[u.Name], 1
		case x < 0.2 && p.spec.Price < 50_000:
			qty = int32(s.between(10, 20)) // a warung buying in bulk: grosir
		}
		if _, err := till.Sales.AddItem(s.ctx, req(&posv1.AddItemRequest{SaleId: sale.GetId(), ProductId: p.id, Qty: qty, ProductUnitId: unit})); err != nil {
			if isStock(err) {
				continue
			}
			panic(seedErr{"AddItem", err})
		}
	}
	cur := must(till.Sales.GetSale(s.ctx, req(&posv1.GetSaleRequest{Id: sale.GetId()})))("GetSale").GetSale()
	total := cur.GetTotal()
	if total <= 0 {
		_, _ = till.Sales.DiscardSale(s.ctx, req(&posv1.DiscardSaleRequest{SaleId: sale.GetId()}))
		s.sum.SkippedBaskets++
		return
	}
	rec := &saleRec{id: sale.GetId(), target: target}
	in := &posv1.CompleteSaleRequest{SaleId: sale.GetId()}
	withCustomer := s.rnd.Float64() < 0.2
	if off <= -2 && s.rnd.Float64() < 0.09 {
		rec.credit, withCustomer = true, true
		rec.dueInDays = []int{7, 14, 30}[s.rnd.Intn(3)]
		in.IsCredit = true
		in.DueDate = s.now.AddDate(0, 0, 30).Format("2006-01-02") // rewritten by backdate
		if s.rnd.Float64() < 0.5 {
			dp := roundTo(total*3/10, 1000)
			if dp > 0 && dp < total {
				in.DownPayment, in.PaidAmount = dp, dp
				in.PaymentSource = posv1.PaymentSource_PAYMENT_SOURCE_CASH
			}
		}
	} else if s.rnd.Float64() < 0.65 {
		in.PaymentSource, in.PaidAmount = posv1.PaymentSource_PAYMENT_SOURCE_CASH, ((total+4999)/5000)*5000
	} else {
		in.PaymentSource, in.PaidAmount = posv1.PaymentSource_PAYMENT_SOURCE_NON_CASH, total
	}
	if withCustomer {
		must(till.Sales.SetSaleCustomer(s.ctx, req(&posv1.SetSaleCustomerRequest{
			SaleId: sale.GetId(), CustomerId: s.customerIDs[s.rnd.Intn(len(s.customerIDs))],
		})))("SetSaleCustomer")
	}
	if _, err := till.Sales.CompleteSale(s.ctx, req(in)); err != nil {
		if isStock(err) {
			_, _ = till.Sales.DiscardSale(s.ctx, req(&posv1.DiscardSaleRequest{SaleId: sale.GetId()}))
			s.sum.SkippedBaskets++
			return
		}
		panic(seedErr{"CompleteSale", err})
	}
	s.sum.Sales++
	if rec.credit {
		s.sum.CreditSales++
	}
	if !rec.credit && off >= -50 && off <= -1 && s.rnd.Float64() < 0.025 {
		must(s.owner.Sales.RefundSale(s.ctx, req(&posv1.RefundSaleRequest{SaleId: sale.GetId(), Reason: "Barang dikembalikan pelanggan", Restock: true})))("RefundSale")
		rec.refundAt = target.Add(2 * time.Hour)
		s.sum.Refunds++
	}
	s.sales = append(s.sales, rec)
}

func isStock(err error) bool {
	var ce *connect.Error
	return errors.As(err, &ce) && strings.Contains(ce.Message(), "stock")
}

// rx (pharmacy): two prescriptions and the sales that dispense them.
func (s *seeder) rx() {
	if s.typ != justdev.TypePharmacy {
		return
	}
	s.logf("[8/9] resep (prescriptions) dispensed at the till")
	var rxp []*product
	for _, p := range s.products {
		if p.spec.Rx {
			rxp = append(rxp, p)
		}
	}
	if len(rxp) == 0 {
		return
	}
	for i, off := range []int{-20, -6} {
		p := rxp[i%len(rxp)]
		cust := s.customerIDs[i%len(s.customerIDs)]
		pr := must(s.owner.Prescriptions.CreatePrescription(s.ctx, req(&prescriptionv1.CreatePrescriptionRequest{
			CustomerId: cust, IssuerName: "dr. Andi Pratama, Sp.PD", IssuedAt: s.day(off).Format("2006-01-02"),
			Items: []*prescriptionv1.PrescriptionItemInput{{ProductId: p.id, PrescribedQty: 10, DosageInstructions: "3 x sehari 1 sesudah makan"}},
			Note:  "Resep dev",
		})))("CreatePrescription").GetPrescription()
		till := s.sellers[len(s.sellers)-1] // the apoteker
		sale := must(till.Sales.StartSale(s.ctx, req(&posv1.StartSaleRequest{})))("StartSale").GetSale()
		must(till.Sales.SetSaleCustomer(s.ctx, req(&posv1.SetSaleCustomerRequest{SaleId: sale.GetId(), CustomerId: cust})))("SetSaleCustomer")
		must(till.Sales.AttachPrescription(s.ctx, req(&posv1.AttachPrescriptionRequest{SaleId: sale.GetId(), PrescriptionId: pr.GetId()})))("AttachPrescription")
		must(till.Sales.AddItem(s.ctx, req(&posv1.AddItemRequest{SaleId: sale.GetId(), ProductId: p.id, Qty: 10, ProductUnitId: p.base})))("AddItem Rx")
		cur := must(till.Sales.GetSale(s.ctx, req(&posv1.GetSaleRequest{Id: sale.GetId()})))("GetSale").GetSale()
		must(till.Sales.CompleteSale(s.ctx, req(&posv1.CompleteSaleRequest{
			SaleId: sale.GetId(), PaymentSource: posv1.PaymentSource_PAYMENT_SOURCE_CASH, PaidAmount: ((cur.GetTotal() + 4999) / 5000) * 5000,
		})))("CompleteSale Rx")
		s.sales = append(s.sales, &saleRec{id: sale.GetId(), target: s.at(off, 16, 10)})
		s.sum.Sales++
	}
}

// laterOrders: restock orders in the states the restock list filters by.
// Created after the sales so their stock is not sold before it arrived.
func (s *seeder) laterOrders() {
	s.logf("[9/9] restock orders in every status, expenses, transfers between accounts")
	p := func(i int) *product { return s.products[i%len(s.products)] }
	line := func(i int, packs int64) poLine {
		pr := p(i)
		f := int64(1)
		if len(pr.spec.Units) > 0 {
			f = pr.spec.Units[len(pr.spec.Units)-1].Factor
		}
		return poLine{p: pr, qty: packs * f}
	}
	// PARTIAL: two lines, only the first delivered.
	partialAt := s.at(-10, 11, 0)
	po, _ := s.order(s.owner, 0, []poLine{line(0, 4), line(4, 3)}, "Sebagian dikirim dulu", "FK/PART/01", true, []int{0}, partialAt)
	s.orders = append(s.orders, &orderRec{id: po.GetId(), created: s.at(-12, 10, 0), arrival: partialAt})
	// SENT, waiting for delivery.
	po, _ = s.order(s.owner, 1, []poLine{line(1, 5), line(2, 2)}, "Menunggu kiriman", "", true, nil, s.now)
	s.orders = append(s.orders, &orderRec{id: po.GetId(), created: s.at(-2, 10, 15)})
	// DRAFT, still being written.
	po, _ = s.order(s.owner, 2, []poLine{line(3, 2)}, "Draf restok minggu depan", "", false, nil, s.now)
	s.orders = append(s.orders, &orderRec{id: po.GetId(), created: s.at(0, 8, 30)})
	// VOIDED.
	po, _ = s.order(s.owner, 0, []poLine{line(5, 1)}, "Salah pemasok, dibatalkan", "", false, nil, s.now)
	must(s.owner.POs.VoidPurchaseOrder(s.ctx, req(&purchasingv1.VoidPurchaseOrderRequest{Id: po.GetId()})))("VoidPurchaseOrder")
	s.orders = append(s.orders, &orderRec{id: po.GetId(), created: s.at(-20, 13, 0)})

	all := must(s.owner.POs.ListPurchaseOrders(s.ctx, req(&purchasingv1.ListPurchaseOrdersRequest{Limit: 1000})))("ListPurchaseOrders")
	for _, o := range all.GetOrders() {
		s.sum.PurchaseOrders[strings.TrimPrefix(o.GetStatus().String(), "PO_STATUS_")]++
	}
}

// expenses: monthly costs and the takings banked every week, all back-dated
// through the API (these RPCs take the date).
func (s *seeder) expenses() {
	exp := func(name string, off int, amount int64, note, who string) {
		id := s.expenseCats[name]
		if id == "" {
			return
		}
		must(s.owner.Finance.RecordExpense(s.ctx, req(&financev1.RecordExpenseRequest{
			AccountId: s.accounts["bank"], Amount: amount, OccurredOn: s.at(off, 10, 0).Unix(),
			CategoryId: id, Note: note, Counterparty: who,
		})))("RecordExpense " + name)
	}
	exp("Sewa", -HistoryDays+2, 3_500_000, "Sewa ruko bulan ini", "Pak Haji Usman")
	exp("Listrik & air", -45, 850_000, "PLN + PDAM", "PLN")
	exp("Listrik & air", -15, 870_000, "PLN + PDAM", "PLN")
	exp("Gaji", -32, 6_000_000, "Gaji karyawan", "")
	exp("Gaji", -2, 6_000_000, "Gaji karyawan", "")
	exp("Transport", -25, 150_000, "Ongkos ambil barang", "")
	// Banked weekly: about what a week of takings brings in at this size, so
	// neither the till nor QRIS runs far below zero.
	cashOut, qrisOut := int64(400_000), int64(250_000)
	if s.size == SizeDemo {
		cashOut, qrisOut = 4_000_000, 1_500_000
	}
	for off := -HistoryDays + 7; off <= -1; off += 7 {
		must(s.owner.Finance.TransferFunds(s.ctx, req(&financev1.TransferFundsRequest{
			FromAccountId: s.accounts["cash"], ToAccountId: s.accounts["bank"], Amount: cashOut,
			OccurredOn: s.at(off, 17, 30).Unix(), Note: "Setor tunai ke BCA",
		})))("TransferFunds")
		must(s.owner.Finance.TransferFunds(s.ctx, req(&financev1.TransferFundsRequest{
			FromAccountId: s.accounts["qris"], ToAccountId: s.accounts["bank"], Amount: qrisOut, Fee: 2_500,
			OccurredOn: s.at(off, 17, 45).Unix(), Note: "Tarik saldo QRIS",
		})))("TransferFunds QRIS")
	}
}

func bearerOf(a *api) string { return a.token }
