package priceagreement_test

import (
	"context"
	"testing"
	"time"

	"connectrpc.com/connect"
	"github.com/stretchr/testify/require"
	"gorm.io/gorm"

	inventoryifacev1 "github.com/justmart/backend/gen/inventory_iface/v1"
	"github.com/justmart/backend/internal/model"
	priceagreementsvc "github.com/justmart/backend/internal/service/priceagreement"
	"github.com/justmart/backend/internal/service/servicetest"
)

type lastBuyFixture struct {
	db          *gorm.DB
	svc         *priceagreementsvc.PriceAgreementService
	ctx         context.Context
	ownerID     string
	warehouseID string
}

func newLastBuyFixture(t *testing.T) *lastBuyFixture {
	t.Helper()
	db, cfg := servicetest.New(t)
	f := &lastBuyFixture{db: db, svc: priceagreementsvc.NewPriceAgreementService(db)}
	f.ownerID = servicetest.EnsureOwner(t, db, cfg)
	f.ctx = servicetest.OwnerCtx(context.Background(), f.ownerID)
	var main model.Warehouse
	require.NoError(t, db.Where("is_default = ?", true).First(&main).Error)
	f.warehouseID = main.ID
	return f
}

// restockLog appends a restock log row (price = NET per BASE unit) received
// daysAgo days ago, optionally tied to a receipt.
func (f *lastBuyFixture) restockLog(t *testing.T, productID, supplierID string, perBase int64, daysAgo int, receiptID *string) time.Time {
	t.Helper()
	at := time.Now().Add(-time.Duration(daysAgo) * 24 * time.Hour).Truncate(time.Second)
	row := model.ProductRestockLog{
		WarehouseID: f.warehouseID, ProductID: productID, SupplierID: supplierID,
		Price: perBase, Qty: 24, RestockCreatedAt: at, RestockArrivedAt: at, ReceiptID: receiptID,
	}
	require.NoError(t, f.db.Create(&row).Error)
	return at
}

// receiptWithPackLot seeds a received order line whose lot carries an exact
// NET pack price (what CreateReceipt stamps when the PO line had one) and
// returns the receipt id.
func (f *lastBuyFixture) receiptWithPackLot(t *testing.T, productID, supplierID string, perBase, packPrice, packFactor int64) string {
	t.Helper()
	po := model.PurchaseOrder{SupplierID: supplierID, Status: "RECEIVED", CreatedBy: f.ownerID, WarehouseID: f.warehouseID}
	require.NoError(t, f.db.Create(&po).Error)
	item := model.PurchaseOrderItem{PurchaseOrderID: po.ID, ProductID: productID, OrderedQty: 24, ReceivedQty: 24,
		UnitCostPrice: perBase, PackCostPrice: packPrice, UnitName: "box", UnitFactor: packFactor}
	require.NoError(t, f.db.Create(&item).Error)
	rcv := model.PurchaseReceipt{PurchaseOrderID: po.ID, ReceivedAt: time.Now(), ReceivedBy: f.ownerID}
	require.NoError(t, f.db.Create(&rcv).Error)
	lot := model.Batch{ProductID: productID, SupplierID: &supplierID, BatchNumber: "LP-1",
		ExpiryDate: time.Now().AddDate(1, 0, 0), CostPrice: perBase, CostPackPrice: packPrice, CostPackFactor: packFactor,
		ReceivedAt: time.Now()}
	require.NoError(t, f.db.Create(&lot).Error)
	ri := model.PurchaseReceiptItem{PurchaseReceiptID: rcv.ID, PurchaseOrderItemID: item.ID, ProductID: productID,
		Qty: 24, UnitCostPrice: perBase, ExpiryDate: lot.ExpiryDate, BatchID: &lot.ID, UnitName: "box", UnitFactor: packFactor}
	require.NoError(t, f.db.Create(&ri).Error)
	return rcv.ID
}

func (f *lastBuyFixture) agreement(t *testing.T, supplierID, productID, unitID string) string {
	t.Helper()
	resp, err := f.svc.CreatePriceAgreement(f.ctx, connect.NewRequest(&inventoryifacev1.CreatePriceAgreementRequest{
		SupplierId: supplierID, ProductId: productID, ProductUnitId: unitID, Price: 10000,
	}))
	require.NoError(t, err)
	return resp.Msg.Agreement.Id
}

// acceptance: AGREE-1
func TestListPriceAgreements_LastPurchasePerAgreementUnit(t *testing.T) {
	t.Parallel()
	f := newLastBuyFixture(t)
	supA := seedSupplier(t, f.db, "LBA")
	supB := seedSupplier(t, f.db, "LBB")
	productID, pcsID, boxID := seedProductWithUnits(t, f.db, "LB1")

	f.restockLog(t, productID, supA, 900, 10, nil)          // older: ignored
	newest := f.restockLog(t, productID, supA, 950, 2, nil) // newest from A
	f.restockLog(t, productID, supB, 700, 1, nil)           // another supplier: never mixed in

	boxA := f.agreement(t, supA, productID, boxID)
	pcsA := f.agreement(t, supA, productID, pcsID)
	otherProduct, _, boxOther := seedProductWithUnits(t, f.db, "LB2")
	never := f.agreement(t, supA, otherProduct, boxOther)

	resp, err := f.svc.ListPriceAgreements(f.ctx, connect.NewRequest(&inventoryifacev1.ListPriceAgreementsRequest{
		SupplierId: supA, Limit: 50,
	}))
	require.NoError(t, err)
	byID := map[string]*inventoryifacev1.PriceAgreement{}
	for _, a := range resp.Msg.Agreements {
		byID[a.Id] = a
	}
	require.Len(t, byID, 3)
	require.Equal(t, int64(950*12), byID[boxA].LastPurchasePrice, "per-base price x the box factor")
	require.Equal(t, newest.Unix(), byID[boxA].LastPurchaseAt)
	require.Equal(t, int64(950), byID[pcsA].LastPurchasePrice)
	require.Equal(t, newest.Unix(), byID[pcsA].LastPurchaseAt)
	require.Zero(t, byID[never].LastPurchasePrice, "never bought from this supplier")
	require.Zero(t, byID[never].LastPurchaseAt)
}

// acceptance: AGREE-2, AGREE-3
func TestGetPriceAgreement_LastPurchaseUsesTheExactPackPrice(t *testing.T) {
	t.Parallel()
	f := newLastBuyFixture(t)
	supA := seedSupplier(t, f.db, "LPA")
	productID, pcsID, boxID := seedProductWithUnits(t, f.db, "LP1")

	// A box of 12 bought at Rp 11.000 NET: per base that is 917 (rounded), and
	// 917 x 12 = 11.004 -- the exact pack price must win for a box agreement.
	rcv := f.receiptWithPackLot(t, productID, supA, 917, 11000, 12)
	at := f.restockLog(t, productID, supA, 917, 1, &rcv)

	// AGREE-3: the create response already carries it.
	created, err := f.svc.CreatePriceAgreement(f.ctx, connect.NewRequest(&inventoryifacev1.CreatePriceAgreementRequest{
		SupplierId: supA, ProductId: productID, ProductUnitId: boxID, Price: 10500,
	}))
	require.NoError(t, err)
	require.Equal(t, int64(11000), created.Msg.Agreement.LastPurchasePrice)

	got, err := f.svc.GetPriceAgreement(f.ctx, connect.NewRequest(&inventoryifacev1.GetPriceAgreementRequest{Id: created.Msg.Agreement.Id}))
	require.NoError(t, err)
	require.Equal(t, int64(11000), got.Msg.Agreement.LastPurchasePrice)
	require.Equal(t, at.Unix(), got.Msg.Agreement.LastPurchaseAt)

	// A pcs agreement on the same purchase: no pack of its size, so per base.
	pcs := f.agreement(t, supA, productID, pcsID)
	got, err = f.svc.GetPriceAgreement(f.ctx, connect.NewRequest(&inventoryifacev1.GetPriceAgreementRequest{Id: pcs}))
	require.NoError(t, err)
	require.Equal(t, int64(917), got.Msg.Agreement.LastPurchasePrice)
}
