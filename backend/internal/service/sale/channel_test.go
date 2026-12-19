package sale_test

import (
	"context"
	"testing"

	"connectrpc.com/connect"
	"github.com/stretchr/testify/require"
	"gorm.io/gorm"

	posifacev1 "github.com/justmart/backend/gen/pos_iface/v1"
	"github.com/justmart/backend/internal/events"
	"github.com/justmart/backend/internal/model"
	"github.com/justmart/backend/internal/service/common"
	salesvc "github.com/justmart/backend/internal/service/sale"
)

// Card R9: ojol channels typed in by hand (Saluran penjualan).

// ojolChannel makes a channel of MAIN paying into its own wallet.
func ojolChannel(t *testing.T, db *gorm.DB, ownerID, name string, markupBP, commissionBP int32, fee int64) model.SalesChannel {
	t.Helper()
	var wh model.Warehouse
	require.NoError(t, db.Where("is_default = ?", true).First(&wh).Error)
	acc := model.FinancialAccount{Type: "EWALLET", Name: "Dompet " + name, Status: "ACTIVE", CreatedBy: ownerID}
	require.NoError(t, db.Create(&acc).Error)
	ch := model.SalesChannel{WarehouseID: wh.ID, Name: name, MarkupBP: markupBP, RoundTo: 500, CommissionBP: commissionBP,
		CommissionFee: fee, AccountID: &acc.ID, Enabled: true, Active: true}
	require.NoError(t, db.Create(&ch).Error)
	return ch
}

func setChannel(svc *salesvc.SaleService, ctx context.Context, saleID, channelID string) (*posifacev1.Sale, error) {
	r, err := svc.SetOrderInfo(ctx, connect.NewRequest(&posifacev1.SetOrderInfoRequest{SaleId: saleID, ChannelId: &channelID}))
	if err != nil {
		return nil, err
	}
	return r.Msg.Sale, nil
}

// acceptance: RESTO-104
func TestSetOrderInfo_ChannelPricesTheOrder(t *testing.T) {
	t.Parallel()
	svc, ctx, db, ownerID := newSaleSvc(t)
	restaurantShop(t, db, 500, common.CounterFlowPayFirst) // Servis 5%
	gf := ojolChannel(t, db, ownerID, "GoFood", 1900, 2000, 1000)
	saleID := cartOf(t, svc, ctx, db, ownerID, "ch-1", 32_000, 2)
	// A second dish with its own GoFood price.
	own := seedProduct(t, db, "ch-2", "Es teh", 8_000)
	seedStock(t, db, own, ownerID, 10)
	require.NoError(t, db.Create(&model.SalesChannelPrice{ChannelID: gf.ID, ProductID: own, Price: 10_000}).Error)
	_, err := svc.AddItem(ctx, connect.NewRequest(&posifacev1.AddItemRequest{SaleId: saleID, ProductId: own, Qty: 1}))
	require.NoError(t, err)
	// A promo discount on the first dish (Kasir only).
	first := db.Model(&model.Product{}).Where("sku = ?", "ch-1")
	var pid string
	require.NoError(t, first.Select("id").Scan(&pid).Error)
	require.NoError(t, db.Create(&model.ProductDiscount{ProductID: pid, DiscountType: "FIXED", PerItem: true, Value: 2_000}).Error)

	s, err := setChannel(svc, ctx, saleID, gf.ID)
	require.NoError(t, err)
	require.Equal(t, posifacev1.OrderType_ORDER_TYPE_OJOL, s.OrderType, "a channel makes it Ojol")
	require.Equal(t, gf.ID, s.ChannelId)
	require.Equal(t, "GoFood", s.ChannelName)
	byName := map[string]*posifacev1.SaleItem{}
	for _, it := range s.Items {
		byName[it.ProductId] = it
	}
	require.Equal(t, int64(38_000), byName[pid].UnitPriceSnapshot, "Kasir price +19%, to Rp 500")
	require.Zero(t, byName[pid].LineDiscount, "no Kasir promo on the platform's price")
	require.True(t, byName[pid].ChannelPriced)
	require.Equal(t, int64(10_000), byName[own].UnitPriceSnapshot, "its own GoFood price")
	require.Equal(t, int64(86_000), s.Subtotal)
	require.Zero(t, s.ServiceCharge, "an ojol order has no service charge")
	require.Equal(t, int64(86_000), s.Total)

	// A dish added afterwards is priced for GoFood too.
	r, err := svc.AddItem(ctx, connect.NewRequest(&posifacev1.AddItemRequest{SaleId: saleID, ProductId: own, Qty: 1}))
	require.NoError(t, err)
	require.Equal(t, int64(96_000), r.Msg.Sale.Total)

	// The platform's order number.
	ref := " GF-8812 "
	r2, err := svc.SetOrderInfo(ctx, connect.NewRequest(&posifacev1.SetOrderInfoRequest{SaleId: saleID, ChannelRef: &ref}))
	require.NoError(t, err)
	require.Equal(t, "GF-8812", r2.Msg.Sale.ChannelRef)
	require.Equal(t, gf.ID, r2.Msg.Sale.ChannelId, "absent channel_id = unchanged")

	// Back to Makan di sini: the channel goes and the Kasir prices (and the
	// promo, and the service charge) come back.
	r2, err = svc.SetOrderInfo(ctx, connect.NewRequest(&posifacev1.SetOrderInfoRequest{SaleId: saleID, OrderType: posifacev1.OrderType_ORDER_TYPE_DINE_IN}))
	require.NoError(t, err)
	s = r2.Msg.Sale
	require.Empty(t, s.ChannelId)
	require.Empty(t, s.ChannelRef)
	require.Equal(t, int64(2*30_000+2*8_000), s.Subtotal, "64.000 - 2 x 2.000 promo + 2 x 8.000")
	require.Equal(t, int64(3_800), s.ServiceCharge)
	for _, it := range s.Items {
		require.False(t, it.ChannelPriced)
	}

	// Ojol with no channel keeps the Kasir prices.
	ojol, err := svc.SetOrderInfo(ctx, connect.NewRequest(&posifacev1.SetOrderInfoRequest{SaleId: saleID, OrderType: posifacev1.OrderType_ORDER_TYPE_OJOL}))
	require.NoError(t, err)
	require.Equal(t, int64(76_000), ojol.Msg.Sale.Total)
	require.Empty(t, ojol.Msg.Sale.ChannelId)
}

// acceptance: RESTO-104
func TestSetOrderInfo_ChannelRefusals(t *testing.T) {
	t.Parallel()
	svc, ctx, db, ownerID := newSaleSvc(t)
	restaurantShop(t, db, 0, common.CounterFlowPayFirst)
	gf := ojolChannel(t, db, ownerID, "GoFood", 1900, 2000, 1000)
	off := ojolChannel(t, db, ownerID, "GrabFood", 1900, 2000, 0)
	require.NoError(t, db.Model(&model.SalesChannel{}).Where("id = ?", off.ID).Update("enabled", false).Error)
	saleID := cartOf(t, svc, ctx, db, ownerID, "cr-1", 20_000, 1)

	_, err := setChannel(svc, ctx, saleID, off.ID)
	require.Equal(t, "channel.not_found", tokenOf(err), "a channel switched off is not offered")
	_, err = setChannel(svc, ctx, saleID, "00000000-0000-4000-8000-000000000999")
	require.Equal(t, "channel.not_found", tokenOf(err))
	long := "GF-12345678901234567890123456789012345678"
	_, err = svc.SetOrderInfo(ctx, connect.NewRequest(&posifacev1.SetOrderInfoRequest{SaleId: saleID, ChannelRef: &long}))
	require.Equal(t, "sale.channel_ref_too_long", tokenOf(err))

	// A channel switched off after it was picked keeps its order.
	_, err = setChannel(svc, ctx, saleID, gf.ID)
	require.NoError(t, err)
	require.NoError(t, db.Model(&model.SalesChannel{}).Where("id = ?", gf.ID).Update("enabled", false).Error)
	s, err := setChannel(svc, ctx, saleID, gf.ID)
	require.NoError(t, err)
	require.Equal(t, gf.ID, s.ChannelId)
	// A table's bill takes none.
	area := model.TableArea{WarehouseID: gf.WarehouseID, Name: "Dalam", Active: true}
	require.NoError(t, db.Create(&area).Error)
	tbl := model.DiningTable{WarehouseID: gf.WarehouseID, AreaID: area.ID, Name: "4", Active: true}
	require.NoError(t, db.Create(&tbl).Error)
	onTable := cartOf(t, svc, ctx, db, ownerID, "cr-2", 20_000, 1)
	require.NoError(t, db.Model(&model.Sale{}).Where("id = ?", onTable).Update("table_id", tbl.ID).Error)
	require.NoError(t, db.Model(&model.SalesChannel{}).Where("id = ?", gf.ID).Update("enabled", true).Error)
	_, err = setChannel(svc, ctx, onTable, gf.ID)
	require.Equal(t, "sale.channel_on_table", tokenOf(err))
}

// acceptance: RESTO-105
func TestCompleteSale_ChannelPaysIntoItsWallet(t *testing.T) {
	t.Parallel()
	svc, ctx, db, ownerID := newSaleSvc(t)
	restaurantShop(t, db, 500, common.CounterFlowPayFirst)
	seedTakingsAccount(t, db, ownerID, "Kas", "cash_account_id")
	gf := ojolChannel(t, db, ownerID, "GoFood", 1900, 2000, 1000)
	saleID := cartOf(t, svc, ctx, db, ownerID, "cp-1", 32_000, 1)
	_, err := setChannel(svc, ctx, saleID, gf.ID)
	require.NoError(t, err)

	// The platform pays: no tenders, no Tempo.
	_, err = svc.CompleteSale(ctx, connect.NewRequest(&posifacev1.CompleteSaleRequest{SaleId: saleID, Tenders: []*posifacev1.TenderInput{
		{Method: posifacev1.TenderMethod_TENDER_METHOD_CASH, Amount: 38_000, Received: 50_000},
	}}))
	require.Equal(t, salesvc.ChannelPaidByPlatformToken, tokenOf(err))

	resp, err := svc.CompleteSale(ctx, connect.NewRequest(&posifacev1.CompleteSaleRequest{SaleId: saleID, PaymentSource: posifacev1.PaymentSource_PAYMENT_SOURCE_CASH}))
	require.NoError(t, err)
	s := resp.Msg.Sale
	require.Equal(t, posifacev1.PaymentSource_PAYMENT_SOURCE_NON_CASH, s.PaymentSource, "never cash in the drawer")
	require.Equal(t, int64(38_000), s.Total)
	require.Equal(t, int64(38_000), s.PaidAmount)
	require.Equal(t, "GoFood", s.ChannelName)
	require.Equal(t, int64(8_600), s.ChannelCommission, "20% + Rp 1.000")
	require.Equal(t, *gf.AccountID, s.ChannelAccountId)

	var ev events.SaleCompleted
	lastEvent(t, db, events.TopicSaleCompleted, &ev)
	require.Equal(t, *gf.AccountID, ev.AccountID, "into the GoFood wallet, not the till's accounts")
	require.Equal(t, int64(38_000), ev.Amount)
	require.Equal(t, int64(8_600), ev.ChannelCommission)
	require.Equal(t, "GoFood", ev.ChannelName)

	// A later change to the channel never changes the sale.
	require.NoError(t, db.Model(&model.SalesChannel{}).Where("id = ?", gf.ID).Updates(map[string]any{"name": "Gojek", "commission_bp": 3000}).Error)
	got, err := svc.GetSale(ctx, connect.NewRequest(&posifacev1.GetSaleRequest{Id: saleID}))
	require.NoError(t, err)
	require.Equal(t, "GoFood", got.Msg.Sale.ChannelName)
	require.Equal(t, int64(8_600), got.Msg.Sale.ChannelCommission)

	// A refund goes back out of the wallet, commission included.
	_, err = svc.RefundSale(ctx, connect.NewRequest(&posifacev1.RefundSaleRequest{SaleId: saleID, Reason: "pesanan dibatalkan"}))
	require.NoError(t, err)
	var rf events.SaleRefunded
	lastEvent(t, db, events.TopicSaleRefunded, &rf)
	require.Equal(t, *gf.AccountID, rf.AccountID)
	require.Equal(t, int64(38_000), rf.Amount)
	require.Equal(t, int64(8_600), rf.ChannelCommission)

	// Tempo is refused too.
	second := cartOf(t, svc, ctx, db, ownerID, "cp-2", 10_000, 1)
	_, err = setChannel(svc, ctx, second, gf.ID)
	require.NoError(t, err)
	_, err = svc.CompleteSale(ctx, connect.NewRequest(&posifacev1.CompleteSaleRequest{SaleId: second, IsCredit: true, DueDate: "2099-01-01"}))
	require.Equal(t, salesvc.ChannelPaidByPlatformToken, tokenOf(err))
}
