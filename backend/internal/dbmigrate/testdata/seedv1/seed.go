package main

import (
	"context"
	"errors"
	"fmt"
	"math/rand"
	"net/http"
	"strings"
	"time"

	"connectrpc.com/connect"

	authv1 "github.com/justmart/backend/gen/auth_iface/v1"
	customerv1 "github.com/justmart/backend/gen/customer_iface/v1"
	"github.com/justmart/backend/gen/customer_iface/v1/customerifacev1connect"
	inventoryv1 "github.com/justmart/backend/gen/inventory_iface/v1"
	"github.com/justmart/backend/gen/inventory_iface/v1/inventoryifacev1connect"
	posv1 "github.com/justmart/backend/gen/pos_iface/v1"
	"github.com/justmart/backend/gen/pos_iface/v1/posifacev1connect"
	prescriptionv1 "github.com/justmart/backend/gen/prescription_iface/v1"
	"github.com/justmart/backend/gen/prescription_iface/v1/prescriptionifacev1connect"
	purchasingv1 "github.com/justmart/backend/gen/purchasing_iface/v1"
	"github.com/justmart/backend/gen/purchasing_iface/v1/purchasingifacev1connect"
	settingsv1 "github.com/justmart/backend/gen/settings_iface/v1"
	"github.com/justmart/backend/gen/settings_iface/v1/settingsifacev1connect"
	stocktakev1 "github.com/justmart/backend/gen/stocktake_iface/v1"
	"github.com/justmart/backend/gen/stocktake_iface/v1/stocktakeifacev1connect"
	userv1 "github.com/justmart/backend/gen/user_iface/v1"
	"github.com/justmart/backend/gen/user_iface/v1/userifacev1connect"
	warehousev1 "github.com/justmart/backend/gen/warehouse_iface/v1"
	"github.com/justmart/backend/gen/warehouse_iface/v1/warehouseifacev1connect"
)

// The seeded logins. Every fixture user has the same password; the upgrade
// test signs in as each of them after the upgrade.
const (
	ownerEmail = "owner@v170.local"
	password   = "v170-pass"
)

// Login is one seeded user, by role (the stored string).
type Login struct{ Role, Email string }

// The users each shop gets. The retail shop's apoteker was created while the
// shop was a pharmacy, before it was switched to retail (a leftover role).
func logins(typ string) []Login {
	l := []Login{
		{"OWNER", ownerEmail},
		{"PHARMACIST", "admin@v170.local"},
		{"CASHIER", "kasir@v170.local"},
		{"CASHIER", "kasir2@v170.local"},
		{"APOTEKER", "apoteker@v170.local"},
	}
	_ = typ
	return l
}

// api is the v1.7.0 Connect API as one user, pinned to a warehouse.
type api struct {
	token      string
	Auth       userifacev1connect.AuthServiceClient
	Users      userifacev1connect.UserServiceClient
	Warehouses warehouseifacev1connect.WarehouseServiceClient
	Transfers  warehouseifacev1connect.StockTransferServiceClient
	Products   inventoryifacev1connect.ProductServiceClient
	Batches    inventoryifacev1connect.BatchServiceClient
	Suppliers  inventoryifacev1connect.SupplierServiceClient
	Makers     inventoryifacev1connect.ManufacturerServiceClient
	Tiers      inventoryifacev1connect.ProductPriceTierServiceClient
	Customers  customerifacev1connect.CustomerServiceClient
	Sales      posifacev1connect.SaleServiceClient
	POs        purchasingifacev1connect.PurchaseOrderServiceClient
	Receipts   purchasingifacev1connect.PurchaseReceiptServiceClient
	Payments   purchasingifacev1connect.PurchasePaymentServiceClient
	Rx         prescriptionifacev1connect.PrescriptionServiceClient
	Settings   settingsifacev1connect.SettingsServiceClient
	Stocktake  stocktakeifacev1connect.StocktakeServiceClient
}

func newAPI(base, token, wh string) *api {
	u := base + "/api"
	hc := &http.Client{Timeout: 60 * time.Second}
	opt := connect.WithInterceptors(connect.UnaryInterceptorFunc(func(next connect.UnaryFunc) connect.UnaryFunc {
		return func(ctx context.Context, r connect.AnyRequest) (connect.AnyResponse, error) {
			if token != "" {
				r.Header().Set("Authorization", "Bearer "+token)
			}
			if wh != "" {
				r.Header().Set("X-Warehouse-Id", wh)
			}
			return next(ctx, r)
		}
	}))
	return &api{
		token:      token,
		Auth:       userifacev1connect.NewAuthServiceClient(hc, u, opt),
		Users:      userifacev1connect.NewUserServiceClient(hc, u, opt),
		Warehouses: warehouseifacev1connect.NewWarehouseServiceClient(hc, u, opt),
		Transfers:  warehouseifacev1connect.NewStockTransferServiceClient(hc, u, opt),
		Products:   inventoryifacev1connect.NewProductServiceClient(hc, u, opt),
		Batches:    inventoryifacev1connect.NewBatchServiceClient(hc, u, opt),
		Suppliers:  inventoryifacev1connect.NewSupplierServiceClient(hc, u, opt),
		Makers:     inventoryifacev1connect.NewManufacturerServiceClient(hc, u, opt),
		Tiers:      inventoryifacev1connect.NewProductPriceTierServiceClient(hc, u, opt),
		Customers:  customerifacev1connect.NewCustomerServiceClient(hc, u, opt),
		Sales:      posifacev1connect.NewSaleServiceClient(hc, u, opt),
		POs:        purchasingifacev1connect.NewPurchaseOrderServiceClient(hc, u, opt),
		Receipts:   purchasingifacev1connect.NewPurchaseReceiptServiceClient(hc, u, opt),
		Payments:   purchasingifacev1connect.NewPurchasePaymentServiceClient(hc, u, opt),
		Rx:         prescriptionifacev1connect.NewPrescriptionServiceClient(hc, u, opt),
		Settings:   settingsifacev1connect.NewSettingsServiceClient(hc, u, opt),
		Stocktake:  stocktakeifacev1connect.NewStocktakeServiceClient(hc, u, opt),
	}
}

type seedErr struct {
	what string
	err  error
}

func (e seedErr) Error() string { return e.what + ": " + e.err.Error() }

func must[T any](res *connect.Response[T], err error) func(string) *T {
	return func(what string) *T {
		if err != nil {
			panic(seedErr{what, err})
		}
		return res.Msg
	}
}

func req[T any](m *T) *connect.Request[T] { return connect.NewRequest(m) }

type product struct {
	spec  productSpec
	id    string
	base  string
	units map[string]string
}

// saleRec is one seeded sale and the day it is moved to (days before now).
type saleRec struct {
	id       string
	daysAgo  int
	hour     int
	refunded bool
}

type orderRec struct {
	id              string
	createdDaysAgo  int
	receivedDaysAgo int // -1 = nothing received
}

type seeder struct {
	ctx  context.Context
	base string
	o    options
	rnd  *rand.Rand
	spec shopSpec

	owner, ownerB *api
	sellers       []*api
	sellerB       *api
	apoteker      *api
	mainWH, brWH  string
	ownerID       string

	supplierIDs, makerIDs, customerIDs []string
	products                           []*product
	sales                              []*saleRec
	orders                             []*orderRec
	transferID, stocktakeID, voidedID  string
	expiredBatches                     []string
	refunds                            int
}

func newSeeder(ctx context.Context, base string, o options) *seeder {
	s := &seeder{ctx: ctx, base: base, o: o, rnd: rand.New(rand.NewSource(20261222))}
	s.spec = retailShop
	if o.typ == "pharmacy" {
		s.spec = pharmacyShop
	}
	if o.size == "big" {
		s.spec.Products = bigCatalog(s.spec.Products, 2000)
	}
	return s
}

func (s *seeder) logf(f string, a ...any) { fmt.Printf(f+"\n", a...) }

func (s *seeder) run() (err error) {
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
	s.shop()
	s.people()
	s.catalog()
	s.stock()
	s.trade()
	s.rx()
	s.laterOrders()
	s.countStock()
	return nil
}

func (s *seeder) login(email string, wh string) *api {
	r := must(newAPI(s.base, "", "").Auth.Login(s.ctx, req(&userv1.LoginRequest{Email: email, Password: password})))("Login " + email)
	return newAPI(s.base, r.GetAccessToken(), wh)
}

func (s *seeder) signIn() {
	s.logf("[1] sign in")
	s.owner = s.login(ownerEmail, "")
	me := must(s.owner.Auth.Me(s.ctx, req(&userv1.MeRequest{})))("Me")
	s.ownerID = me.GetUser().GetId()
	ws := must(s.owner.Warehouses.ListUserWarehouses(s.ctx, req(&warehousev1.ListUserWarehousesRequest{Limit: 100})))("ListUserWarehouses")
	for _, m := range ws.GetMemberships() {
		if m.GetIsDefault() {
			s.mainWH = m.GetWarehouseId()
		}
	}
	if s.mainWH == "" {
		panic(seedErr{"ListUserWarehouses", errors.New("no default warehouse")})
	}
	s.owner = newAPI(s.base, s.owner.token, s.mainWH)
}

func (s *seeder) setType(t settingsv1.BussinessType) {
	must(s.owner.Settings.UpdateSettings(s.ctx, req(&settingsv1.UpdateSettingsRequest{
		LowStockThreshold: 10, AppTitle: s.spec.Title, BusinessType: t, RefundWindowDays: 14,
	})))("UpdateSettings")
}

// shop: the business type, the title, the refund window, the receipt and the
// second warehouse. A retail shop starts as a pharmacy (its apoteker is made
// then) and is switched to retail in people().
func (s *seeder) shop() {
	s.logf("[2] shop settings, a second warehouse")
	s.setType(settingsv1.BussinessType_BUSSINESS_TYPE_PHARMACY_SHOP)
	must(s.owner.Settings.SetReceiptSettings(s.ctx, req(&settingsv1.SetReceiptSettingsRequest{
		Header: s.spec.Title + "\nJl. Merdeka No. 17, Bandung\nTelp 022-4201717",
		Footer: "Terima kasih\nBarang yang sudah dibeli tidak dapat ditukar", Width: 48,
	})))("SetReceiptSettings")
	w := must(s.owner.Warehouses.CreateWarehouse(s.ctx, req(&warehousev1.CreateWarehouseRequest{
		Code: "CBG-02", Name: "Cabang Cimahi", Address: "Jl. Raya Cibabat No. 45, Cimahi", Phone: "022-6652100",
	})))("CreateWarehouse")
	s.brWH = w.GetWarehouse().GetId()
	_, _ = s.owner.Warehouses.GrantWarehouseAccess(s.ctx, req(&warehousev1.GrantWarehouseAccessRequest{UserId: s.ownerID, WarehouseId: s.brWH}))
	s.ownerB = newAPI(s.base, s.owner.token, s.brWH)
}

func (s *seeder) people() {
	s.logf("[3] users of every role, customers")
	roles := map[string]authv1.Role{"PHARMACIST": authv1.Role_ROLE_PHARMACIST, "CASHIER": authv1.Role_ROLE_CASHIER, "APOTEKER": authv1.Role_ROLE_APOTEKER}
	for _, l := range logins(s.o.typ)[1:] {
		r := must(s.owner.Users.CreateUser(s.ctx, req(&userv1.CreateUserRequest{
			Email: l.Email, Name: strings.Split(l.Email, "@")[0], Password: password, Role: roles[l.Role],
		})))("CreateUser " + l.Email)
		branch := l.Email == "kasir2@v170.local" || l.Role == "PHARMACIST"
		if branch {
			must(s.owner.Warehouses.GrantWarehouseAccess(s.ctx, req(&warehousev1.GrantWarehouseAccessRequest{
				UserId: r.GetUser().GetId(), WarehouseId: s.brWH,
			})))("GrantWarehouseAccess")
		}
	}
	if s.o.typ == "retail" {
		// The switch v1.7.0 offered in Pengaturan: the apoteker stays.
		s.setType(settingsv1.BussinessType_BUSSINESS_TYPE_RETAIL)
	}
	for _, l := range logins(s.o.typ)[1:] {
		switch {
		case l.Email == "kasir2@v170.local":
			s.sellerB = s.login(l.Email, s.brWH)
		case l.Role == "APOTEKER":
			s.apoteker = s.login(l.Email, s.mainWH)
			if s.o.typ == "pharmacy" {
				s.sellers = append(s.sellers, s.apoteker)
			}
		case l.Role == "CASHIER":
			s.sellers = append(s.sellers, s.login(l.Email, s.mainWH))
		}
	}
	for _, c := range s.spec.Customers {
		r := must(s.owner.Customers.CreateCustomer(s.ctx, req(&customerv1.CreateCustomerRequest{Name: c.Name, Phone: c.Phone, Address: c.Address})))("CreateCustomer")
		s.customerIDs = append(s.customerIDs, r.GetCustomer().GetId())
	}
}

func (s *seeder) catalog() {
	s.logf("[4] pabrik, suppliers, %d products, grosir tiers", len(s.spec.Products))
	for _, m := range s.spec.Makers {
		r := must(s.owner.Makers.CreateManufacturer(s.ctx, req(&inventoryv1.CreateManufacturerRequest{Code: m[0], Name: m[1], Address: m[2]})))("CreateManufacturer")
		s.makerIDs = append(s.makerIDs, r.GetManufacturer().GetId())
	}
	for _, sp := range s.spec.Suppliers {
		r := must(s.owner.Suppliers.CreateSupplier(s.ctx, req(&inventoryv1.CreateSupplierRequest{
			Code: sp.Code, Name: sp.Name, Phone: sp.Phone, Address: sp.Address,
			BankName: sp.Bank, BankAccountNumber: sp.Account, BankAccountHolder: sp.Name,
		})))("CreateSupplier " + sp.Code)
		s.supplierIDs = append(s.supplierIDs, r.GetSupplier().GetId())
	}
	for i, p := range s.spec.Products {
		var units []*inventoryv1.ProductUnitInput
		for j, u := range p.Units {
			units = append(units, &inventoryv1.ProductUnitInput{Name: u.Name, Factor: u.Factor, SellPrice: u.Price,
				Sellable: true, Purchasable: true, SortOrder: int32(j + 1), Active: true})
		}
		exp := inventoryv1.ExpiryDefault_EXPIRY_DEFAULT_MANUAL
		if p.NoExpiry {
			exp = inventoryv1.ExpiryDefault_EXPIRY_DEFAULT_NONE
		}
		r := must(s.owner.Products.CreateProduct(s.ctx, req(&inventoryv1.CreateProductRequest{
			Sku: p.SKU, Name: p.Name, Unit: p.Base, UnitPrice: p.Price, PrescriptionRequired: p.Rx,
			Units: units, ExpiryDefault: exp, ManufacturerId: s.makerIDs[i%len(s.makerIDs)],
		})))("CreateProduct " + p.SKU)
		pr := &product{spec: p, id: r.GetProduct().GetId(), units: map[string]string{}}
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
}

type poLine struct {
	p    *product
	qty  int64 // base units
	unit string
}

// order creates, optionally sends, and receives the listed lines of a restock
// order, all as client c (whose warehouse receives).
func (s *seeder) order(c *api, sup int, lines []poLine, note string, send bool, receive []int, receivedDaysAgo int) *purchasingv1.PurchaseOrder {
	var items []*purchasingv1.PurchaseOrderItemInput
	packs := make([]int32, len(lines))
	for i, l := range lines {
		unitID, factor := l.p.base, int64(1)
		for _, u := range l.p.spec.Units {
			if (l.unit == "" && l.qty%u.Factor == 0 && u.Factor > factor) || u.Name == l.unit {
				unitID, factor = l.p.units[u.Name], u.Factor
			}
		}
		packs[i] = int32(l.qty / factor)
		items = append(items, &purchasingv1.PurchaseOrderItemInput{
			ProductId: l.p.id, OrderedQty: packs[i], ProductUnitId: unitID, PackCostPrice: l.p.spec.Cost * factor,
			ManufacturerId: s.makerIDs[i%len(s.makerIDs)],
		})
	}
	po := must(c.POs.CreatePurchaseOrder(s.ctx, req(&purchasingv1.CreatePurchaseOrderRequest{
		SupplierId: s.supplierIDs[sup], Items: items, Note: note, InvoiceNo: fmt.Sprintf("FK/%s/%d", s.spec.Suppliers[sup].Code, len(s.orders)+1),
		PpnEnabled: sup == 2, PpnRate: 11,
	})))("CreatePurchaseOrder").GetOrder()
	if !send {
		return po
	}
	must(c.POs.SendPurchaseOrder(s.ctx, req(&purchasingv1.SendPurchaseOrderRequest{Id: po.GetId()})))("SendPurchaseOrder")
	if len(receive) == 0 {
		return po
	}
	var rl []*purchasingv1.ReceiveLineInput
	for _, i := range receive {
		l := lines[i]
		in := &purchasingv1.ReceiveLineInput{PurchaseOrderItemId: orderItemID(po, l.p.id), Qty: packs[i],
			BatchNumber: fmt.Sprintf("B%02d-%03d", receivedDaysAgo%100, s.rnd.Intn(1000))}
		if l.p.spec.NoExpiry {
			in.ExpirySource = inventoryv1.ExpirySource_EXPIRY_SOURCE_NONE
		} else {
			days := l.p.spec.ExpiryDays
			if days == 0 {
				days = 600
			}
			in.ExpiryDate = time.Now().AddDate(0, 0, days).Format("2006-01-02")
		}
		rl = append(rl, in)
	}
	must(c.Receipts.CreateReceipt(s.ctx, req(&purchasingv1.CreateReceiptRequest{
		PurchaseOrderId: po.GetId(), Lines: rl, InvoiceNo: po.GetInvoiceNo(),
		ReceivedAt: time.Now().AddDate(0, 0, -receivedDaysAgo).Format("2006-01-02"),
	})))("CreateReceipt")
	return po
}

// stock: the opening restock per supplier (received ~a year ago), the
// branch's own delivery, a transfer.
func (s *seeder) stock() {
	s.logf("[5] opening restock, branch stock, a transfer")
	perProduct := int64(s.o.sales*3/len(s.products)) + 60
	bySup := map[int][]poLine{}
	for i, p := range s.products {
		sup := i % len(s.supplierIDs)
		q := perProduct * int64(p.spec.Weight)
		if p.spec.Price > 200_000 {
			q = 10
		}
		bySup[sup] = append(bySup[sup], poLine{p: p, qty: packRound(p, q)})
	}
	for sup := 0; sup < len(s.supplierIDs); sup++ {
		lines := bySup[sup]
		if len(lines) == 0 {
			continue
		}
		// Chunks: a 2 000-product catalog would make one order of 700 lines.
		for start := 0; start < len(lines); start += 40 {
			chunk := lines[start:min(start+40, len(lines))]
			all := make([]int, len(chunk))
			for i := range all {
				all[i] = i
			}
			po := s.order(s.owner, sup, chunk, "Restok awal", true, all, 370)
			s.orders = append(s.orders, &orderRec{id: po.GetId(), createdDaysAgo: 372, receivedDaysAgo: 370})
			switch sup {
			case 0: // paid in full -> CLOSED
				must(s.owner.Payments.PayPurchase(s.ctx, req(&purchasingv1.PayPurchaseRequest{PurchaseOrderId: po.GetId(), Amount: po.GetOrderedTotal(), Note: "Transfer BCA"})))("PayPurchase")
			case 1: // half paid
				must(s.owner.Payments.PayPurchase(s.ctx, req(&purchasingv1.PayPurchaseRequest{PurchaseOrderId: po.GetId(), Amount: po.GetOrderedTotal() / 2, Note: "DP"})))("PayPurchase")
			}
		}
	}
	// The branch's own delivery of a few non-Rx products.
	var bl []poLine
	for _, p := range s.products[:min(6, len(s.products))] {
		if !p.spec.Rx {
			bl = append(bl, poLine{p: p, qty: packRound(p, 40)})
		}
	}
	all := make([]int, len(bl))
	for i := range all {
		all[i] = i
	}
	po := s.order(s.ownerB, 0, bl, "Kiriman untuk cabang", true, all, 300)
	s.orders = append(s.orders, &orderRec{id: po.GetId(), createdDaysAgo: 301, receivedDaysAgo: 300})

	// One transfer MAIN -> branch.
	for _, p := range s.products[6:] {
		if p.spec.Rx {
			continue
		}
		bs := must(s.owner.Batches.ListBatches(s.ctx, req(&inventoryv1.ListBatchesRequest{ProductId: p.id, OnlyInStock: true, Limit: 5})))("ListBatches")
		if len(bs.GetBatches()) == 0 {
			continue
		}
		t := must(s.owner.Transfers.CreateTransfer(s.ctx, req(&warehousev1.CreateTransferRequest{
			FromWarehouseId: s.mainWH, ToWarehouseId: s.brWH, Note: "Isi stok cabang",
			Lines: []*warehousev1.CreateTransferLineInput{{BatchId: bs.GetBatches()[0].GetId(), Qty: 12}},
		})))("CreateTransfer")
		s.transferID = t.GetTransfer().GetId()
		break
	}
	// Two lots that will be EXPIRED (their expiry is moved into the past by
	// the backdate pass; the API refuses a past expiry): one in each warehouse.
	for _, p := range s.products {
		if p.spec.NoExpiry || p.spec.Rx {
			continue
		}
		b := must(s.owner.Batches.CreateBatch(s.ctx, req(&inventoryv1.CreateBatchRequest{
			ProductId: p.id, SupplierId: s.supplierIDs[0], BatchNumber: "EXP-" + p.spec.SKU,
			ExpiryDate: time.Now().AddDate(0, 0, 30).Format("2006-01-02"), CostPrice: p.spec.Cost,
			InitialQuantity: 7, ReceivedAt: time.Now().AddDate(0, 0, -200).Format("2006-01-02"),
			ManufacturerId: s.makerIDs[0],
		})))("CreateBatch expired")
		s.expiredBatches = append(s.expiredBatches, b.GetBatch().GetId())
		b2 := must(s.ownerB.Batches.CreateBatch(s.ctx, req(&inventoryv1.CreateBatchRequest{
			ProductId: p.id, SupplierId: s.supplierIDs[0], BatchNumber: "EXPB-" + p.spec.SKU,
			ExpiryDate: time.Now().AddDate(0, 0, 30).Format("2006-01-02"), CostPrice: p.spec.Cost,
			InitialQuantity: 5, ReceivedAt: time.Now().AddDate(0, 0, -150).Format("2006-01-02"),
		})))("CreateBatch expired branch")
		s.expiredBatches = append(s.expiredBatches, b2.GetBatch().GetId())
		break
	}
}

// orderItemID finds the order's line for a product. The order's items are
// matched by product, never by position: Postgres hands them back in no fixed
// order, so receiving "the i-th item" put one line's quantity on another and
// failed with receive_exceeds_remaining. A seeded order has one line per
// product.
func orderItemID(po *purchasingv1.PurchaseOrder, productID string) string {
	for _, it := range po.GetItems() {
		if it.GetProductId() == productID {
			return it.GetId()
		}
	}
	panic(seedErr{"order item", fmt.Errorf("order %s has no line for product %s", po.GetId(), productID)})
}

func packRound(p *product, q int64) int64 {
	f := int64(1)
	for _, u := range p.spec.Units {
		if u.Factor > f && u.Factor <= q {
			f = u.Factor
		}
	}
	return ((q + f - 1) / f) * f
}

// trade: the sales, spread over the year by the backdate pass.
func (s *seeder) trade() {
	s.logf("[6] %d sales (cash, non-cash), a refund, a voided draft", s.o.sales)
	var sellable []*product
	for _, p := range s.products {
		if !p.spec.Rx && p.spec.Price < 200_000 {
			sellable = append(sellable, p)
		}
	}
	branchGoods := sellable[:min(4, len(sellable))]
	for i := 0; i < s.o.sales; i++ {
		daysAgo := 360 - i*359/max(1, s.o.sales-1) // ~a year, oldest first
		till := s.sellers[s.rnd.Intn(len(s.sellers))]
		goods := sellable
		if i%5 == 4 && daysAgo < 290 {
			till, goods = s.sellerB, branchGoods
		} else if i%7 == 0 {
			till = s.owner
		}
		s.sell(till, goods, daysAgo, 9+s.rnd.Intn(11))
	}
	// A refund (inside the 14-day window when it happened: done right after).
	for _, r := range s.sales {
		if r.daysAgo < 200 && !r.refunded {
			must(s.owner.Sales.RefundSale(s.ctx, req(&posv1.RefundSaleRequest{SaleId: r.id, Reason: "Barang dikembalikan", Restock: true})))("RefundSale")
			r.refunded = true
			s.refunds++
			break
		}
	}
	// A voided draft.
	sale := must(s.sellers[0].Sales.StartSale(s.ctx, req(&posv1.StartSaleRequest{})))("StartSale void").GetSale()
	must(s.sellers[0].Sales.AddItem(s.ctx, req(&posv1.AddItemRequest{SaleId: sale.GetId(), ProductId: sellable[0].id, Qty: 1, ProductUnitId: sellable[0].base})))("AddItem void")
	must(s.sellers[0].Sales.VoidSale(s.ctx, req(&posv1.VoidSaleRequest{SaleId: sale.GetId()})))("VoidSale")
	s.voidedID = sale.GetId()
}

func (s *seeder) sell(till *api, goods []*product, daysAgo, hour int) {
	sale := must(till.Sales.StartSale(s.ctx, req(&posv1.StartSaleRequest{})))("StartSale").GetSale()
	used := map[string]bool{}
	for l, n := 0, 1+s.rnd.Intn(3); l < n; l++ {
		p := goods[s.rnd.Intn(len(goods))]
		if used[p.id] {
			continue
		}
		used[p.id] = true
		unit, qty := p.base, int32(1+s.rnd.Intn(3))
		if len(p.spec.Units) > 0 && s.rnd.Float64() < 0.08 {
			unit, qty = p.units[p.spec.Units[0].Name], 1
		} else if len(p.spec.Tiers) > 0 && s.rnd.Float64() < 0.1 {
			qty = int32(p.spec.Tiers[0].MinQty) // a grosir line
			if p.spec.Tiers[0].Unit != "" {
				unit = p.units[p.spec.Tiers[0].Unit]
			}
		}
		if _, err := till.Sales.AddItem(s.ctx, req(&posv1.AddItemRequest{SaleId: sale.GetId(), ProductId: p.id, Qty: qty, ProductUnitId: unit})); err != nil {
			if isStock(err) {
				continue
			}
			panic(seedErr{"AddItem", err})
		}
	}
	cur := must(till.Sales.GetSale(s.ctx, req(&posv1.GetSaleRequest{Id: sale.GetId()})))("GetSale").GetSale()
	if cur.GetTotal() <= 0 {
		_, _ = till.Sales.DiscardSale(s.ctx, req(&posv1.DiscardSaleRequest{SaleId: sale.GetId()}))
		return
	}
	if s.rnd.Float64() < 0.2 {
		must(till.Sales.SetSaleCustomer(s.ctx, req(&posv1.SetSaleCustomerRequest{SaleId: sale.GetId(), CustomerId: s.customerIDs[s.rnd.Intn(len(s.customerIDs))]})))("SetSaleCustomer")
	}
	in := &posv1.CompleteSaleRequest{SaleId: sale.GetId(), PaymentSource: posv1.PaymentSource_PAYMENT_SOURCE_CASH,
		PaidAmount: ((cur.GetTotal() + 4999) / 5000) * 5000}
	if s.rnd.Float64() < 0.35 {
		in.PaymentSource, in.PaidAmount = posv1.PaymentSource_PAYMENT_SOURCE_NON_CASH, cur.GetTotal()
	}
	if _, err := till.Sales.CompleteSale(s.ctx, req(in)); err != nil {
		if isStock(err) {
			_, _ = till.Sales.DiscardSale(s.ctx, req(&posv1.DiscardSaleRequest{SaleId: sale.GetId()}))
			return
		}
		panic(seedErr{"CompleteSale", err})
	}
	s.sales = append(s.sales, &saleRec{id: sale.GetId(), daysAgo: daysAgo, hour: hour})
}

func isStock(err error) bool {
	var ce *connect.Error
	return errors.As(err, &ce) && strings.Contains(strings.ToLower(ce.Message()), "stock")
}

// rx (pharmacy): a dispensed prescription and an open one.
func (s *seeder) rx() {
	if s.o.typ != "pharmacy" {
		return
	}
	s.logf("[7] resep")
	var p *product
	for _, x := range s.products {
		if x.spec.Rx {
			p = x
			break
		}
	}
	for i, daysAgo := range []int{40, 3} {
		pr := must(s.owner.Rx.CreatePrescription(s.ctx, req(&prescriptionv1.CreatePrescriptionRequest{
			CustomerId: s.customerIDs[i], IssuerName: "dr. Andi Pratama, Sp.PD",
			IssuedAt: time.Now().AddDate(0, 0, -daysAgo).Format("2006-01-02"),
			Items:    []*prescriptionv1.PrescriptionItemInput{{ProductId: p.id, PrescribedQty: 10, DosageInstructions: "3 x sehari 1"}},
			Note:     "Resep fixture",
		})))("CreatePrescription").GetPrescription()
		if i == 1 {
			continue // stays ACTIVE, not dispensed
		}
		sale := must(s.apoteker.Sales.StartSale(s.ctx, req(&posv1.StartSaleRequest{})))("StartSale Rx").GetSale()
		must(s.apoteker.Sales.SetSaleCustomer(s.ctx, req(&posv1.SetSaleCustomerRequest{SaleId: sale.GetId(), CustomerId: s.customerIDs[i]})))("SetSaleCustomer Rx")
		must(s.apoteker.Sales.AttachPrescription(s.ctx, req(&posv1.AttachPrescriptionRequest{SaleId: sale.GetId(), PrescriptionId: pr.GetId()})))("AttachPrescription")
		must(s.apoteker.Sales.AddItem(s.ctx, req(&posv1.AddItemRequest{SaleId: sale.GetId(), ProductId: p.id, Qty: 10, ProductUnitId: p.base})))("AddItem Rx")
		cur := must(s.apoteker.Sales.GetSale(s.ctx, req(&posv1.GetSaleRequest{Id: sale.GetId()})))("GetSale Rx").GetSale()
		must(s.apoteker.Sales.CompleteSale(s.ctx, req(&posv1.CompleteSaleRequest{SaleId: sale.GetId(),
			PaymentSource: posv1.PaymentSource_PAYMENT_SOURCE_CASH, PaidAmount: cur.GetTotal()})))("CompleteSale Rx")
		s.sales = append(s.sales, &saleRec{id: sale.GetId(), daysAgo: daysAgo, hour: 16})
	}
}

// laterOrders: restock orders in every status the list filters by.
func (s *seeder) laterOrders() {
	s.logf("[8] restock orders in every status")
	line := func(i int, packs int64) poLine {
		p := s.products[i%len(s.products)]
		f := int64(1)
		if len(p.spec.Units) > 0 {
			f = p.spec.Units[len(p.spec.Units)-1].Factor
		}
		return poLine{p: p, qty: packs * f}
	}
	po := s.order(s.owner, 0, []poLine{line(0, 4), line(4, 3)}, "Sebagian dikirim dulu", true, []int{0}, 10) // PARTIAL
	s.orders = append(s.orders, &orderRec{id: po.GetId(), createdDaysAgo: 12, receivedDaysAgo: 10})
	po = s.order(s.owner, 1, []poLine{line(1, 5), line(2, 2)}, "Menunggu kiriman", true, nil, 0) // SENT
	s.orders = append(s.orders, &orderRec{id: po.GetId(), createdDaysAgo: 2, receivedDaysAgo: -1})
	po = s.order(s.owner, 2, []poLine{line(3, 2)}, "Draf restok", false, nil, 0) // DRAFT
	s.orders = append(s.orders, &orderRec{id: po.GetId(), createdDaysAgo: 1, receivedDaysAgo: -1})
	po = s.order(s.owner, 0, []poLine{line(5, 1)}, "Salah pemasok", false, nil, 0) // VOID
	must(s.owner.POs.VoidPurchaseOrder(s.ctx, req(&purchasingv1.VoidPurchaseOrderRequest{Id: po.GetId()})))("VoidPurchaseOrder")
	s.orders = append(s.orders, &orderRec{id: po.GetId(), createdDaysAgo: 20, receivedDaysAgo: -1})
	po = s.order(s.owner, 1, []poLine{line(6, 2)}, "Diterima lengkap", true, []int{0}, 30) // RECEIVED, unpaid
	s.orders = append(s.orders, &orderRec{id: po.GetId(), createdDaysAgo: 33, receivedDaysAgo: 30})
}

// countStock: a completed stocktake in MAIN with one difference.
func (s *seeder) countStock() {
	s.logf("[9] a stocktake")
	st := must(s.owner.Stocktake.StartStocktake(s.ctx, req(&stocktakev1.StartStocktakeRequest{Name: "Opname semester"})))("StartStocktake").GetSession()
	var ids []string
	for _, p := range s.products[:min(3, len(s.products))] {
		bs := must(s.owner.Batches.ListBatches(s.ctx, req(&inventoryv1.ListBatchesRequest{ProductId: p.id, OnlyInStock: true, Limit: 1})))("ListBatches")
		for _, b := range bs.GetBatches() {
			ids = append(ids, b.GetId())
		}
	}
	must(s.owner.Stocktake.AddBatchesToSession(s.ctx, req(&stocktakev1.AddBatchesToSessionRequest{SessionId: st.GetId(), BatchIds: ids})))("AddBatchesToSession")
	got := must(s.owner.Stocktake.GetStocktake(s.ctx, req(&stocktakev1.GetStocktakeRequest{Id: st.GetId()})))("GetStocktake")
	for i, l := range got.GetLines() {
		counted := l.GetExpectedQty()
		if i == 0 && counted > 2 {
			counted -= 2 // two missing
		}
		must(s.owner.Stocktake.RecordCount(s.ctx, req(&stocktakev1.RecordCountRequest{LineId: l.GetId(), CountedQty: int32(counted)})))("RecordCount")
	}
	must(s.owner.Stocktake.CompleteStocktake(s.ctx, req(&stocktakev1.CompleteStocktakeRequest{SessionId: st.GetId()})))("CompleteStocktake")
	s.stocktakeID = st.GetId()
}
