package priceagreement

import (
	"context"
	"time"

	"connectrpc.com/connect"
	"gorm.io/gorm"

	inventoryifacev1 "github.com/justmart/backend/gen/inventory_iface/v1"
	"github.com/justmart/backend/internal/model"
)

// attachLastPurchase fills last_purchase_price / last_purchase_at on a page of
// agreements: what this shop last paid THIS supplier for THIS product, for 1
// of the agreement's unit. Two queries for the whole page, never one per row.
//
// Source = the newest product_restock_logs row for (product, supplier), newest
// by restock_arrived_at (the receipt's received date), then created_at, then id;
// across every warehouse (agreements are company-wide). Its `price` is the NET
// cost per BASE unit CreateReceipt stamped on the lot (common.NetUnitCost: line
// discount off, PPN included when the order had it). So the figure is
// price x unit_factor of the agreement -- EXCEPT when that receipt line was
// bought in a pack of exactly the agreement's factor: then the lot's exact NET
// pack price (batches.cost_pack_price, same basis, 00064) is used, because the
// per-base price is rounded (a box of 30 at Rp 65.000 is 2.167/base, and
// 2.167 x 30 = 65.010). The lot is found through the log's receipt
// (purchase_receipt_items -> batches) on the same product, pack factor and
// per-base cost.
//
// 0/0 = never bought from this supplier (or only before the restock log existed).
func attachLastPurchase(ctx context.Context, db *gorm.DB, agreements []*inventoryifacev1.PriceAgreement) error {
	if len(agreements) == 0 {
		return nil
	}
	productSet, supplierSet := map[string]bool{}, map[string]bool{}
	var productIDs, supplierIDs []string
	for _, a := range agreements {
		if !productSet[a.ProductId] {
			productSet[a.ProductId] = true
			productIDs = append(productIDs, a.ProductId)
		}
		if !supplierSet[a.SupplierId] {
			supplierSet[a.SupplierId] = true
			supplierIDs = append(supplierIDs, a.SupplierId)
		}
	}
	db = db.WithContext(ctx)

	// Newest log row per (product, supplier): ROW_NUMBER window, both engines.
	ranked := db.Table("product_restock_logs").
		Select("product_id, supplier_id, price, receipt_id, restock_arrived_at, "+
			"ROW_NUMBER() OVER (PARTITION BY product_id, supplier_id "+
			"ORDER BY restock_arrived_at DESC, created_at DESC, id DESC) AS rn").
		Where("product_id IN ? AND supplier_id IN ?", productIDs, supplierIDs)
	var logs []struct {
		ProductID        string    `gorm:"column:product_id"`
		SupplierID       string    `gorm:"column:supplier_id"`
		Price            int64     `gorm:"column:price"`
		ReceiptID        *string   `gorm:"column:receipt_id"`
		RestockArrivedAt time.Time `gorm:"column:restock_arrived_at"`
	}
	if err := db.Table("(?) AS l", ranked).
		Select("l.product_id, l.supplier_id, l.price, l.receipt_id, l.restock_arrived_at").
		Where("l.rn = 1").
		Scan(&logs).Error; err != nil {
		return connect.NewError(connect.CodeInternal, err)
	}
	if len(logs) == 0 {
		return nil
	}

	// Exact pack prices of the lots those receipts created.
	var receiptIDs []string
	for _, l := range logs {
		if l.ReceiptID != nil && *l.ReceiptID != "" {
			receiptIDs = append(receiptIDs, *l.ReceiptID)
		}
	}
	type packKey struct {
		receiptID, productID string
		costPrice, factor    int64
	}
	packPrice := map[packKey]int64{}
	if len(receiptIDs) > 0 {
		var packs []struct {
			ReceiptID      string `gorm:"column:receipt_id"`
			ProductID      string `gorm:"column:product_id"`
			CostPrice      int64  `gorm:"column:cost_price"`
			CostPackPrice  int64  `gorm:"column:cost_pack_price"`
			CostPackFactor int64  `gorm:"column:cost_pack_factor"`
		}
		if err := db.Table("purchase_receipt_items AS ri").
			Select("ri.purchase_receipt_id AS receipt_id, ri.product_id AS product_id, "+
				"b.cost_price AS cost_price, b.cost_pack_price AS cost_pack_price, b.cost_pack_factor AS cost_pack_factor").
			Joins("JOIN batches AS b ON b.id = ri.batch_id").
			Where("ri.purchase_receipt_id IN ? AND b.cost_pack_factor > 0 AND b.cost_pack_price > 0", receiptIDs).
			Scan(&packs).Error; err != nil {
			return connect.NewError(connect.CodeInternal, err)
		}
		for _, p := range packs {
			packPrice[packKey{p.ReceiptID, p.ProductID, p.CostPrice, p.CostPackFactor}] = p.CostPackPrice
		}
	}

	type pair struct{ productID, supplierID string }
	byPair := make(map[pair]int, len(logs))
	for i, l := range logs {
		byPair[pair{l.ProductID, l.SupplierID}] = i
	}
	for _, a := range agreements {
		i, ok := byPair[pair{a.ProductId, a.SupplierId}]
		if !ok {
			continue
		}
		l := logs[i]
		factor := a.UnitFactor
		if factor < 1 {
			factor = 1
		}
		price := l.Price * factor
		if l.ReceiptID != nil {
			if exact, ok := packPrice[packKey{*l.ReceiptID, l.ProductID, l.Price, factor}]; ok {
				price = exact
			}
		}
		a.LastPurchasePrice = price
		a.LastPurchaseAt = l.RestockArrivedAt.Unix()
	}
	return nil
}

// withLastPurchase is agreementToProto + attachLastPurchase for one row (the
// Get / Create / Update / Archive / Unarchive responses).
func (s *PriceAgreementService) withLastPurchase(ctx context.Context, pa *model.PriceAgreement) (*inventoryifacev1.PriceAgreement, error) {
	out := agreementToProto(pa)
	if err := attachLastPurchase(ctx, s.db, []*inventoryifacev1.PriceAgreement{out}); err != nil {
		return nil, err
	}
	return out, nil
}
