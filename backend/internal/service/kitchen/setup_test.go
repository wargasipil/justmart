package kitchen_test

import (
	"context"
	"errors"
	"sync"
	"testing"
	"time"

	"connectrpc.com/connect"
	"github.com/stretchr/testify/require"
	"gorm.io/gorm"

	posifacev1 "github.com/justmart/backend/gen/pos_iface/v1"
	"github.com/justmart/backend/internal/model"
	"github.com/justmart/backend/internal/service/common"
	kitchensvc "github.com/justmart/backend/internal/service/kitchen"
	salesvc "github.com/justmart/backend/internal/service/sale"
	"github.com/justmart/backend/internal/service/servicetest"
)

// Shared fixtures for Dapur (card R8). Engine-agnostic: rows go in through
// GORM on servicetest's DB, the MAIN warehouse is read at runtime.

type env struct {
	svc     *kitchensvc.KitchenService
	sales   *salesvc.SaleService
	db      *gorm.DB
	ctx     context.Context
	ownerID string
	mainWH  string
	printed *printLog
}

// printLog records what the fake printer got.
type printLog struct {
	mu    sync.Mutex
	jobs  []printJob
	fail  error
	calls int
}

type printJob struct {
	station string
	payload string
}

func (p *printLog) all() []printJob {
	p.mu.Lock()
	defer p.mu.Unlock()
	return append([]printJob(nil), p.jobs...)
}

func newEnv(t *testing.T) env {
	t.Helper()
	db, cfg := servicetest.New(t)
	ownerID := servicetest.EnsureOwner(t, db, cfg)
	require.NoError(t, common.SetBussinessType(context.Background(), db, common.BussinessTypeRestaurant))
	var wh model.Warehouse
	require.NoError(t, db.Where("is_default = ?", true).First(&wh).Error)
	svc := kitchensvc.NewKitchenService(db, cfg.Printer)
	log := &printLog{}
	svc.SetDispatch(func(_ context.Context, st *model.KitchenStation, payload []byte, _ string) error {
		log.mu.Lock()
		defer log.mu.Unlock()
		log.calls++
		if log.fail != nil {
			return log.fail
		}
		log.jobs = append(log.jobs, printJob{station: st.Name, payload: string(payload)})
		return nil
	})
	return env{
		svc:     svc,
		sales:   salesvc.NewSaleService(db, cfg.Printer),
		db:      db,
		ctx:     servicetest.OwnerCtx(context.Background(), ownerID),
		ownerID: ownerID,
		mainWH:  wh.ID,
		printed: log,
	}
}

var errPrinterOff = errors.New("dial printer 10.0.0.9:9100: timeout")

func tokenOf(err error) string {
	var ce *connect.Error
	if errors.As(err, &ce) {
		return ce.Message()
	}
	return ""
}

func (e env) category(t *testing.T, name string) string {
	t.Helper()
	c := model.Category{Name: name, Active: true}
	require.NoError(t, e.db.Create(&c).Error)
	return c.ID
}

// dish is a menu item in a category, with stock in MAIN.
func (e env) dish(t *testing.T, name, categoryID string) string {
	t.Helper()
	p := model.Product{SKU: "SKU-" + name, Name: name, Unit: "porsi", UnitPrice: 20_000, Active: true, ProductKind: common.ProductKindItem}
	if categoryID != "" {
		p.CategoryID = &categoryID
	}
	require.NoError(t, e.db.Create(&p).Error)
	require.NoError(t, e.db.Create(&model.ProductUnit{ProductID: p.ID, Name: "porsi", Factor: 1, IsBase: true, SellPrice: 20_000, Sellable: true, Active: true}).Error)
	b := model.Batch{ProductID: p.ID, BatchNumber: "L", ExpiryDate: common.NoExpiryDate, ExpirySource: common.ExpirySourceNone, CostPrice: 1_000, ReceivedAt: time.Now().AddDate(0, 0, -1)}
	require.NoError(t, e.db.Create(&b).Error)
	require.NoError(t, e.db.Create(&model.StockMovement{BatchID: b.ID, Qty: 500, Type: "PURCHASE", Reason: "test", UserID: e.ownerID, WarehouseID: e.mainWH}).Error)
	return p.ID
}

func (e env) station(t *testing.T, name string, kind posifacev1.StationPrinterKind, cats ...string) string {
	t.Helper()
	req := &posifacev1.CreateStationRequest{Name: name, PrinterKind: kind, ShowOnScreen: true, CategoryIds: cats}
	if kind == posifacev1.StationPrinterKind_STATION_PRINTER_KIND_LAN {
		req.PrinterAddress = "192.168.1.40"
	}
	r, err := e.svc.CreateStation(e.ctx, connect.NewRequest(req))
	require.NoError(t, err)
	return r.Msg.Station.Id
}

// line is a dish of an order: product and qty.
type line struct {
	product string
	qty     int32
}

// send opens a cart with the dishes and sends it to the kitchen ("Kirim ke
// dapur"), as ctx.
func (e env) send(t *testing.T, ctx context.Context, lines ...line) *posifacev1.Sale {
	t.Helper()
	st, err := e.sales.StartSale(ctx, connect.NewRequest(&posifacev1.StartSaleRequest{}))
	require.NoError(t, err)
	for _, l := range lines {
		_, err := e.sales.AddItem(ctx, connect.NewRequest(&posifacev1.AddItemRequest{SaleId: st.Msg.Sale.Id, ProductId: l.product, Qty: l.qty}))
		require.NoError(t, err)
	}
	r, err := e.sales.SendSale(ctx, connect.NewRequest(&posifacev1.SendSaleRequest{SaleId: st.Msg.Sale.Id}))
	require.NoError(t, err)
	return r.Msg.Sale
}

func (e env) open(t *testing.T) []*posifacev1.KitchenTicket {
	t.Helper()
	r, err := e.svc.ListTickets(e.ctx, connect.NewRequest(&posifacev1.ListTicketsRequest{}))
	require.NoError(t, err)
	return r.Msg.Tickets
}

func (e env) saleTickets(t *testing.T, saleID string) *posifacev1.ListSaleTicketsResponse {
	t.Helper()
	r, err := e.svc.ListSaleTickets(e.ctx, connect.NewRequest(&posifacev1.ListSaleTicketsRequest{SaleId: saleID}))
	require.NoError(t, err)
	return r.Msg
}

func (e env) finish(t *testing.T, id string) *posifacev1.KitchenTicket {
	t.Helper()
	r, err := e.svc.FinishTicket(e.ctx, connect.NewRequest(&posifacev1.FinishTicketRequest{Id: id}))
	require.NoError(t, err)
	return r.Msg.Ticket
}

// user is a staff member of MAIN with role.
func (e env) user(t *testing.T, role, name string) (string, context.Context) {
	t.Helper()
	u := model.User{Email: name + "@test.local", Name: name, PasswordHash: "x", Role: role, Active: true}
	require.NoError(t, e.db.Create(&u).Error)
	return u.ID, servicetest.CtxInWarehouse(context.Background(), role, u.ID, e.mainWH)
}

func names(ts []*posifacev1.KitchenTicket) []string {
	out := make([]string, 0, len(ts))
	for _, t := range ts {
		out = append(out, t.StationName)
	}
	return out
}
