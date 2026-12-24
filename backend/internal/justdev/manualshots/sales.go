package manualshots

import (
	"context"
	"errors"
	"fmt"
	"net/http"
	"time"

	"connectrpc.com/connect"
	"github.com/chromedp/chromedp"

	customerv1 "github.com/justmart/backend/gen/customer_iface/v1"
	posv1 "github.com/justmart/backend/gen/pos_iface/v1"
	"github.com/justmart/backend/gen/pos_iface/v1/posifacev1connect"
	prescriptionv1 "github.com/justmart/backend/gen/prescription_iface/v1"
	userv1 "github.com/justmart/backend/gen/user_iface/v1"
	"github.com/justmart/backend/gen/user_iface/v1/userifacev1connect"
	"github.com/justmart/backend/internal/justdev"
)

// salesShots are the screens of the selling pages (card UM2): Dasbor, Kasir
// (Tempo, resep), Pesanan, Pelanggan, Resep, Buka / tutup kasir, Analitik.
// The shift shots run in this order: Buka kasir (no shift open), Tutup kasir
// (opens one over the API), the report and the list (after closing it).
var salesShots = []Shot{
	{
		Name: "dasbor-kasir", Path: "/", Ready: `[data-testid="cashier-tiles"]`,
		Prepare: (*Shop).cashierWithSales,
	},
	{
		Name: "kasir-tempo", Path: "/pos", Ready: `[data-testid="pos-search"]`,
		Prepare: func(s *Shop, ctx context.Context) (map[string]string, error) { return s.customerCart(ctx) },
		Steps: func(s *Shop, phone bool) []chromedp.Action[chromedp.Void] {
			return append(openCart(phone),
				chromedp.WaitVisible(chromedp.CSS(`[data-testid="pos-payment"]`)),
				clickJS(`[...document.querySelectorAll('[data-testid="pos-payment"] button')].find(b => b.innerText.trim() === 'Tempo')`),
				chromedp.WaitVisible(chromedp.CSS(`[data-testid="pos-credit"]`)),
				pause(300*time.Millisecond),
			)
		},
	},
	{
		Name: "kasir-resep", Path: "/pos", Ready: `[data-testid="pos-search"]`, Types: []string{"pharmacy"},
		Prepare: func(s *Shop, ctx context.Context) (map[string]string, error) {
			if err := s.activeRx(ctx); err != nil {
				return nil, err
			}
			return s.customerCart(ctx)
		},
		Steps: func(s *Shop, phone bool) []chromedp.Action[chromedp.Void] {
			return append(openCart(phone),
				clickJS(`document.querySelector('[data-testid="pos-attach-rx-optional"], [data-testid="pos-attach-rx"]')`),
				chromedp.WaitVisible(chromedp.CSS(`[data-testid="pos-rx-dialog"]`)),
			)
		},
	},
	{Name: "pesanan-daftar", Path: "/orders?p=all", Ready: `main`, Steps: waitRows(`[aria-label^="Aksi untuk INV-"]`, `INV-\d`)},
	{
		Name: "pesanan-rincian", Ready: `[data-testid="card-items"]`,
		Prepare: func(s *Shop, ctx context.Context) (map[string]string, error) { return nil, s.openNewSale(ctx, false) },
	},
	{
		Name: "pesanan-refund", Ready: `[data-testid="card-items"]`,
		Prepare: func(s *Shop, ctx context.Context) (map[string]string, error) { return nil, s.openNewSale(ctx, false) },
		Steps: func(s *Shop, _ bool) []chromedp.Action[chromedp.Void] {
			return []chromedp.Action[chromedp.Void]{
				clickJS(`[...document.querySelectorAll('button[aria-label^="Aksi lain"]')].find(b => b.offsetParent)`),
				waitJS(`[...document.querySelectorAll('[role=menuitem]')].some(m => m.innerText.trim() === 'Refund' && m.offsetParent)`),
				clickJS(`[...document.querySelectorAll('[role=menuitem]')].find(m => m.innerText.trim() === 'Refund' && m.offsetParent)`),
				chromedp.WaitVisible(chromedp.CSS(`[data-testid="refund-reason"]`)),
				chromedp.SendKeys(chromedp.CSS(`[data-testid="refund-reason"]`), "Salah barang"),
			}
		},
	},
	{
		Name: "pesanan-terima", Ready: `[data-testid="card-items"]`,
		Prepare: func(s *Shop, ctx context.Context) (map[string]string, error) { return nil, s.openNewSale(ctx, true) },
		Steps: func(s *Shop, _ bool) []chromedp.Action[chromedp.Void] {
			return []chromedp.Action[chromedp.Void]{
				clickJS(`[...document.querySelectorAll('button')].find(b => b.offsetParent && b.innerText.trim() === 'Terima pembayaran')`),
				waitJS(`[...document.querySelectorAll('[role=dialog]')].some(d => d.innerText.includes('Masuk ke akun') || d.innerText.includes('Tanggal bayar'))`),
			}
		},
	},
	{Name: "pelanggan-daftar", Path: "/customers", Ready: `main`, Steps: waitRows(`[aria-label^="Aksi untuk "]`, `\d{3,4}[- ]?\d{3,4}`)},
	{
		Name: "pelanggan-piutang", Ready: `main`,
		Prepare: func(s *Shop, ctx context.Context) (map[string]string, error) {
			id, err := s.owingCustomer(ctx)
			if err != nil {
				return nil, err
			}
			s.Open("/customers/" + id + "?tab=receivables")
			return nil, nil
		},
		Steps: func(*Shop, bool) []chromedp.Action[chromedp.Void] {
			return []chromedp.Action[chromedp.Void]{waitJS(`document.body.innerText.includes('Umur piutang')`)}
		},
	},
	{
		Name: "resep-daftar", Path: "/prescriptions", Ready: `main`, Types: []string{"pharmacy"},
		Prepare: func(s *Shop, ctx context.Context) (map[string]string, error) { return nil, s.activeRx(ctx) },
		Steps:   waitRows(`[aria-label^="Aksi untuk RX-"]`, `RX-\d`),
	},
	{Name: "resep-baru", Path: "/prescriptions/new", Ready: `[data-testid="rx-form"]`, Types: []string{"pharmacy"}},
	{
		Name: "shift-buka", Path: "/pos", Ready: `[data-testid="pos-shift"]`,
		Steps: func(s *Shop, _ bool) []chromedp.Action[chromedp.Void] {
			return []chromedp.Action[chromedp.Void]{
				clickJS(`document.querySelector('[data-testid="pos-shift"]')`),
				chromedp.WaitVisible(chromedp.CSS(`[data-testid="pos-shift-open"]`)),
				clickJS(`document.querySelector('[data-testid="pos-shift-open"]')`),
				chromedp.WaitVisible(chromedp.CSS(`[data-testid="shift-open-cash"]`)),
				chromedp.SendKeys(chromedp.CSS(`[data-testid="shift-open-cash"]`), "200000"),
			}
		},
	},
	{
		Name: "shift-tutup", Path: "/pos", Ready: `[data-testid="pos-shift"]`,
		Prepare: func(s *Shop, ctx context.Context) (map[string]string, error) { return nil, s.openShift(ctx) },
		Steps: func(s *Shop, _ bool) []chromedp.Action[chromedp.Void] {
			return []chromedp.Action[chromedp.Void]{
				clickJS(`document.querySelector('[data-testid="pos-shift"]')`),
				chromedp.WaitVisible(chromedp.CSS(`[data-testid="pos-shift-close"]`)),
				clickJS(`document.querySelector('[data-testid="pos-shift-close"]')`),
				chromedp.WaitVisible(chromedp.CSS(`[aria-label="Jumlah lembar 100.000"]`)),
				// Rp 185.000 counted: a little short of what the drawer should hold.
				chromedp.SendKeys(chromedp.CSS(`[aria-label="Jumlah lembar 100.000"]`), "1"),
				chromedp.SendKeys(chromedp.CSS(`[aria-label="Jumlah lembar 50.000"]`), "1"),
				chromedp.SendKeys(chromedp.CSS(`[aria-label="Jumlah lembar 20.000"]`), "1"),
				chromedp.SendKeys(chromedp.CSS(`[aria-label="Jumlah lembar 10.000"]`), "1"),
				chromedp.SendKeys(chromedp.CSS(`[aria-label="Jumlah lembar 5.000"]`), "1"),
				chromedp.WaitVisible(chromedp.CSS(`[data-testid="shift-difference"]`)),
				pause(300 * time.Millisecond),
			}
		},
	},
	{
		Name: "shift-laporan", Ready: `[data-testid="shift-report"]`,
		Prepare: func(s *Shop, ctx context.Context) (map[string]string, error) {
			id, err := s.closeShift(ctx)
			if err != nil {
				return nil, err
			}
			s.Open("/shifts/report/" + id)
			return nil, nil
		},
	},
	{
		Name: "shift-daftar", Path: "/shifts", Ready: `main`,
		Steps: func(*Shop, bool) []chromedp.Action[chromedp.Void] {
			return []chromedp.Action[chromedp.Void]{waitJS(`document.querySelector('main').innerText.includes('Laci 1') && document.querySelector('main').innerText.includes('Ditutup')`)}
		},
	},
	{Name: "analitik", Path: "/analytics", Ready: `[data-testid="chart-card"]`},
	{
		Name: "analitik-produk", Path: "/analytics?view=products", Ready: `main`,
		Steps: func(*Shop, bool) []chromedp.Action[chromedp.Void] {
			return []chromedp.Action[chromedp.Void]{waitJS(`!!document.querySelector('[data-testid="chart-card"], [data-testid="analytics-table"]')`)}
		},
	},
}

// ---------------------------------------------------------------- steps

// clickJS clicks the element an expression finds (an error when none).
func clickJS(find string) chromedp.Action[chromedp.Void] {
	return evalStep(`new Promise((resolve, reject) => {
  let n = 0;
  const tick = () => {
    const el = (` + find + `);
    if (el) { el.scrollIntoView({block: 'center'}); el.click(); setTimeout(() => resolve(true), 150); return; }
    if (++n > 75) { reject(new Error('nothing to click: ` + jsQuote(find) + `')); return; }
    setTimeout(tick, 200);
  };
  tick();
})`)
}

// waitJS waits (up to 15 s) until an expression is true.
func waitJS(cond string) chromedp.Action[chromedp.Void] {
	return evalStep(`new Promise((resolve, reject) => {
  let n = 0;
  const tick = () => {
    let ok = false;
    try { ok = !!(` + cond + `); } catch (e) {}
    if (ok) { resolve(true); return; }
    if (++n > 75) { reject(new Error('still waiting: ` + jsQuote(cond) + `')); return; }
    setTimeout(tick, 200);
  };
  tick();
})`)
}

func jsQuote(s string) string {
	out := make([]rune, 0, len(s))
	for _, r := range s {
		switch r {
		case '\'', '\\':
			out = append(out, '\\', r)
		case '\n':
			out = append(out, ' ')
		default:
			out = append(out, r)
		}
	}
	return string(out)
}

// waitRows waits for a list's first row: a row "..." menu on a desktop,
// text matching a pattern on a phone (whose rows have no menu).
func waitRows(sel, pattern string) func(*Shop, bool) []chromedp.Action[chromedp.Void] {
	return func(_ *Shop, phone bool) []chromedp.Action[chromedp.Void] {
		if phone {
			return []chromedp.Action[chromedp.Void]{waitJS(`/` + pattern + `/.test(document.querySelector('main').innerText)`)}
		}
		return []chromedp.Action[chromedp.Void]{waitJS(`document.querySelector('` + sel + `')`)}
	}
}

// openCart opens the phone's cart sheet (the desktop shows the cart beside).
func openCart(phone bool) []chromedp.Action[chromedp.Void] {
	if !phone {
		return nil
	}
	return []chromedp.Action[chromedp.Void]{
		chromedp.Click(chromedp.CSS(`[data-testid="pos-cart-bar"]`)),
		chromedp.WaitVisible(chromedp.CSS(`[data-testid="pos-cart-sheet"]`)),
	}
}

// ---------------------------------------------------------------- data

// signInAs signs in as another dev user and returns its tokens for the page.
func (s *Shop) signInAs(ctx context.Context, email string) (map[string]string, error) {
	auth := userifacev1connect.NewAuthServiceClient(http.DefaultClient, s.URL+"/api")
	res, err := auth.Login(ctx, connect.NewRequest(&userv1.LoginRequest{Email: email, Password: justdev.DevPassword}))
	if err != nil {
		return nil, fmt.Errorf("sign in as %s: %w", email, err)
	}
	return map[string]string{"justmart_access_token": res.Msg.GetAccessToken(), "justmart_refresh_token": res.Msg.GetRefreshToken()}, nil
}

// cashierWithSales signs in as the dev Kasir after ringing up two cash sales
// as them (once per shop), so their dashboard shows today's sales.
func (s *Shop) cashierWithSales(ctx context.Context) (map[string]string, error) {
	storage, err := s.signInAs(ctx, "kasir@dev.local")
	if err != nil {
		return nil, err
	}
	if s.cashierSold {
		return storage, nil
	}
	token := storage["justmart_access_token"]
	sales := posifacev1connect.NewSaleServiceClient(http.DefaultClient, s.URL+"/api", connect.WithInterceptors(connect.UnaryInterceptorFunc(
		func(next connect.UnaryFunc) connect.UnaryFunc {
			return func(ctx context.Context, req connect.AnyRequest) (connect.AnyResponse, error) {
				req.Header().Set("Authorization", "Bearer "+token)
				req.Header().Set("X-Warehouse-Id", s.WarehouseID)
				return next(ctx, req)
			}
		})))
	for i, p := range s.products {
		sale, err := sales.StartSale(ctx, connect.NewRequest(&posv1.StartSaleRequest{}))
		if err != nil {
			return nil, fmt.Errorf("StartSale as the Kasir: %w", err)
		}
		id := sale.Msg.GetSale().GetId()
		r, err := sales.AddItem(ctx, connect.NewRequest(&posv1.AddItemRequest{SaleId: id, ProductId: p.GetId(), Qty: int32(3 - i)}))
		if err != nil {
			return nil, fmt.Errorf("AddItem as the Kasir: %w", err)
		}
		total := r.Msg.GetSale().GetTotal()
		if _, err := sales.CompleteSale(ctx, connect.NewRequest(&posv1.CompleteSaleRequest{
			SaleId: id, PaymentSource: posv1.PaymentSource_PAYMENT_SOURCE_CASH, PaidAmount: total,
		})); err != nil {
			return nil, fmt.Errorf("CompleteSale as the Kasir: %w", err)
		}
	}
	s.cashierSold = true
	return storage, nil
}

// customer is the demo shop's first customer with a phone number.
func (s *Shop) customer(ctx context.Context) (*customerv1.Customer, error) {
	res, err := s.customers.ListCustomers(ctx, connect.NewRequest(&customerv1.ListCustomersRequest{Limit: 50}))
	if err != nil {
		return nil, fmt.Errorf("ListCustomers: %w", err)
	}
	for _, c := range res.Msg.GetCustomers() {
		if c.GetPhone() != "" {
			return c, nil
		}
	}
	return nil, errors.New("the demo shop has no customer with a phone number")
}

// customerCart is the draft cart of the two products, for a customer.
func (s *Shop) customerCart(ctx context.Context) (map[string]string, error) {
	c, err := s.customer(ctx)
	if err != nil {
		return nil, err
	}
	storage, err := s.draftCart(ctx)
	if err != nil {
		return nil, err
	}
	if _, err := s.sales.SetSaleCustomer(ctx, connect.NewRequest(&posv1.SetSaleCustomerRequest{SaleId: storage["justmart_pos_draft"], CustomerId: c.GetId()})); err != nil {
		return nil, fmt.Errorf("SetSaleCustomer: %w", err)
	}
	return storage, nil
}

// openNewSale completes a fresh sale of the two products (cash, or Tempo for
// a customer due in two weeks) and opens its order page.
func (s *Shop) openNewSale(ctx context.Context, credit bool) error {
	var storage map[string]string
	var err error
	if credit {
		storage, err = s.customerCart(ctx)
	} else {
		storage, err = s.draftCart(ctx)
	}
	if err != nil {
		return err
	}
	id := storage["justmart_pos_draft"]
	req := &posv1.CompleteSaleRequest{SaleId: id, PaymentSource: posv1.PaymentSource_PAYMENT_SOURCE_CASH, PaidAmount: ((s.total / 50_000) + 1) * 50_000}
	if credit {
		down := (s.total / 3 / 1000) * 1000
		req = &posv1.CompleteSaleRequest{
			SaleId: id, IsCredit: true, DueDate: time.Now().AddDate(0, 0, 14).Format("2006-01-02"),
			DownPayment: down, PaymentSource: posv1.PaymentSource_PAYMENT_SOURCE_CASH, PaidAmount: down,
		}
	}
	if _, err := s.sales.CompleteSale(ctx, connect.NewRequest(req)); err != nil {
		return fmt.Errorf("CompleteSale: %w", err)
	}
	s.Open("/orders/" + id)
	return nil
}

// owingCustomer is a customer with a Tempo sale still owed.
func (s *Shop) owingCustomer(ctx context.Context) (string, error) {
	for _, st := range []posv1.SalePaymentStatus{posv1.SalePaymentStatus_SALE_PAYMENT_STATUS_OVERDUE, posv1.SalePaymentStatus_SALE_PAYMENT_STATUS_UNPAID} {
		res, err := s.sales.ListSales(ctx, connect.NewRequest(&posv1.ListSalesRequest{PaymentStatus: st, Limit: 25}))
		if err != nil {
			return "", fmt.Errorf("ListSales: %w", err)
		}
		for _, x := range res.Msg.GetSales() {
			if x.GetCustomerId() != "" {
				return x.GetCustomerId(), nil
			}
		}
	}
	if err := s.openNewSale(ctx, true); err != nil {
		return "", err
	}
	c, err := s.customer(ctx)
	if err != nil {
		return "", err
	}
	return c.GetId(), nil
}

// activeRx makes sure the shop has an active resep for the customer (made
// once per shop).
func (s *Shop) activeRx(ctx context.Context) error {
	if s.rxDone {
		return nil
	}
	if s.rxProduct == "" {
		return errors.New("the demo pharmacy has no prescription-only product")
	}
	c, err := s.customer(ctx)
	if err != nil {
		return err
	}
	_, err = s.rx.CreatePrescription(ctx, connect.NewRequest(&prescriptionv1.CreatePrescriptionRequest{
		CustomerId: c.GetId(), IssuerName: "dr. Andi Pratama, Sp.PD", IssuedAt: time.Now().Format("2006-01-02"),
		PatientAge: 46, PatientAllergy: "Tidak ada",
		Items: []*prescriptionv1.PrescriptionItemInput{{ProductId: s.rxProduct, PrescribedQty: 15, DosageInstructions: "3 × sehari sesudah makan"}},
	}))
	if err != nil {
		return fmt.Errorf("CreatePrescription: %w", err)
	}
	s.rxDone = true
	return nil
}

// openShift opens the warehouse's first drawer with Rp 200.000, records a
// Kas keluar and one cash sale in it (once: the second width finds it open).
func (s *Shop) openShift(ctx context.Context) error {
	cur, err := s.shifts.GetCurrentShift(ctx, connect.NewRequest(&posv1.GetCurrentShiftRequest{}))
	if err != nil {
		return fmt.Errorf("GetCurrentShift: %w", err)
	}
	if sh := cur.Msg.GetShift(); sh != nil {
		s.lastShift = sh.GetId()
		return nil
	}
	op, err := s.shifts.OpenShift(ctx, connect.NewRequest(&posv1.OpenShiftRequest{DrawerId: cur.Msg.GetDrawer().GetId(), OpeningCash: 200_000}))
	if err != nil {
		return fmt.Errorf("OpenShift: %w", err)
	}
	id := op.Msg.GetShift().GetId()
	s.lastShift = id
	if _, err := s.shifts.RecordCashMove(ctx, connect.NewRequest(&posv1.RecordCashMoveRequest{
		ShiftId: id, Direction: posv1.CashMoveDirection_CASH_MOVE_DIRECTION_OUT, Amount: 15_000, Note: "Beli air galon",
	})); err != nil {
		return fmt.Errorf("RecordCashMove: %w", err)
	}
	storage, err := s.draftCart(ctx)
	if err != nil {
		return err
	}
	if _, err := s.sales.CompleteSale(ctx, connect.NewRequest(&posv1.CompleteSaleRequest{
		SaleId: storage["justmart_pos_draft"], PaymentSource: posv1.PaymentSource_PAYMENT_SOURCE_CASH, PaidAmount: s.total, ShiftId: id,
	})); err != nil {
		return fmt.Errorf("CompleteSale in the shift: %w", err)
	}
	return nil
}

// closeShift closes the shift openShift made, counting Rp 2.000 short; the
// second width finds it closed already.
func (s *Shop) closeShift(ctx context.Context) (string, error) {
	// The first width closes the shift shift-tutup opened; the second finds
	// it closed (opening another would add a second row to the list).
	if s.lastShift == "" {
		if err := s.openShift(ctx); err != nil {
			return "", err
		}
	}
	got, err := s.shifts.GetShift(ctx, connect.NewRequest(&posv1.GetShiftRequest{Id: s.lastShift}))
	if err != nil {
		return "", fmt.Errorf("GetShift: %w", err)
	}
	sh := got.Msg.GetShift()
	if sh.GetStatus() == posv1.ShiftStatus_SHIFT_STATUS_CLOSED {
		return sh.GetId(), nil
	}
	// The count: the expected cash minus Rp 2.000, in notes, the rest coins.
	want := sh.GetExpectedCash() - 2_000
	var lines []*posv1.CashCountLine
	for _, d := range []int64{100_000, 50_000, 20_000, 10_000, 5_000, 2_000, 1_000} {
		if n := want / d; n > 0 {
			lines = append(lines, &posv1.CashCountLine{Denomination: d, Count: int32(n)})
			want -= n * d
		}
	}
	if _, err := s.shifts.CloseShift(ctx, connect.NewRequest(&posv1.CloseShiftRequest{ShiftId: sh.GetId(), Count: lines, Coins: want})); err != nil {
		return "", fmt.Errorf("CloseShift: %w", err)
	}
	return sh.GetId(), nil
}
