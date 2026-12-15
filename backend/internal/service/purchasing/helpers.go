package purchasing

import (
	"context"
	"errors"
	"fmt"
	"strings"
	"time"

	"connectrpc.com/connect"
	"gorm.io/gorm"
	"gorm.io/gorm/clause"

	inventoryifacev1 "github.com/justmart/backend/gen/inventory_iface/v1"
	purchasingifacev1 "github.com/justmart/backend/gen/purchasing_iface/v1"
	"github.com/justmart/backend/internal/events"
	"github.com/justmart/backend/internal/model"
	"github.com/justmart/backend/internal/service/common"
)

// restockEntry is one product's restock on a receipt line, fed to recordRestock.
type restockEntry struct {
	WarehouseID   string
	ProductID     string
	SupplierID    string
	Price           int64 // NET unit cost per base unit
	Qty             int64 // base units received
	DiscountType    string
	DiscountValue   int64
	DiscountPerItem bool
	// ManufacturerID is the maker named on the PO line -- the same value, and
	// the same nullable form, this receipt stamps onto the lot. nil when the
	// line named none.
	ManufacturerID  *string
	CreatedAt       time.Time // PO (restock order) created
	ArrivedAt     time.Time // receipt received_at
	ReceiptID     string
}

// recordRestock upserts the last-value restock row for (warehouse, product,
// supplier) and appends an immutable log row. Called per receipt line inside
// CreateReceipt's tx (both engines via clause.OnConflict on the unique index).
func recordRestock(tx *gorm.DB, e restockEntry) error {
	discType := e.DiscountType
	if discType == "" {
		discType = discountFixed
	}
	last := model.ProductLastRestock{
		WarehouseID:       e.WarehouseID,
		ProductID:         e.ProductID,
		SupplierID:        e.SupplierID,
		LastPrice:         e.Price,
		LastQty:           e.Qty,
		LastDiscountType:    discType,
		LastDiscountValue:   e.DiscountValue,
		LastDiscountPerItem: e.DiscountPerItem,
		LastCreatedAt:       e.CreatedAt,
		LastArrivedAt:       e.ArrivedAt,
		UpdatedAt:           e.ArrivedAt,
	}
	if err := tx.Clauses(clause.OnConflict{
		Columns: []clause.Column{{Name: "warehouse_id"}, {Name: "product_id"}, {Name: "supplier_id"}},
		DoUpdates: clause.AssignmentColumns([]string{
			"last_price", "last_qty", "last_discount_type", "last_discount_value",
			"last_discount_per_item", "last_created_at", "last_arrived_at", "updated_at",
		}),
	}).Create(&last).Error; err != nil {
		return connect.NewError(connect.CodeInternal, fmt.Errorf("record last restock: %w", err))
	}

	logRow := model.ProductRestockLog{
		WarehouseID:      e.WarehouseID,
		ProductID:        e.ProductID,
		SupplierID:       e.SupplierID,
		Price:            e.Price,
		Qty:              e.Qty,
		DiscountType:     discType,
		DiscountValue:    e.DiscountValue,
		DiscountPerItem:  e.DiscountPerItem,
		ManufacturerID:   e.ManufacturerID,
		RestockCreatedAt: e.CreatedAt,
		RestockArrivedAt: e.ArrivedAt,
	}
	if e.ReceiptID != "" {
		rid := e.ReceiptID
		logRow.ReceiptID = &rid
	}
	if err := tx.Create(&logRow).Error; err != nil {
		return connect.NewError(connect.CodeInternal, fmt.Errorf("record restock log: %w", err))
	}
	return nil
}

const (
	discountFixed   = "FIXED"
	discountPercent = "PERCENT"
)

// lineCost is what one PO line input resolves to before its discount: the
// GROSS line amount, and the two cost columns the line row stores.
type lineCost struct {
	Gross    int64 // GROSS extended amount, before the line discount
	UnitCost int64 // GROSS per BASE unit (purchase_order_items.unit_cost_price)
	PackCost int64 // GROSS per ONE purchase unit; 0 = legacy line (pack_cost_price)
}

// lineGross prices one PO line input in its purchase unit (factor = base units
// per that unit, >= 1). Shared by CreatePurchaseOrder and UpdatePurchaseOrder so
// the two can never price the same line differently.
//
// pack_cost_price > 0 is the exact path: the supplier's faktur prices a box,
// so the line is chosen qty × box price, to the rupiah. The per-base cost is
// then only DERIVED (rounded half-up, once) for the readers that still want a
// per-base figure: the receipt's fallback, returns, the detail page. Deriving
// the gross back FROM that rounded figure is the bug this replaced: a box of 30
// at Rp 65.000 became 2.167/base, and 50 boxes 3.250.500 instead of 3.250.000.
//
// pack_cost_price == 0 is a legacy client (or a free line): exactly the old
// per-base math, so an order saved before this change re-prices identically.
func lineGross(in *purchasingifacev1.PurchaseOrderItemInput, factor int64) (lineCost, error) {
	if in.UnitCostPrice < 0 || in.PackCostPrice < 0 {
		return lineCost{}, common.TokenError(connect.CodeInvalidArgument, "purchasing.cost_negative")
	}
	if factor < 1 {
		factor = 1
	}
	if in.PackCostPrice > 0 {
		return lineCost{
			Gross:    int64(in.OrderedQty) * in.PackCostPrice,
			UnitCost: (in.PackCostPrice + factor/2) / factor, // round half up
			PackCost: in.PackCostPrice,
		}, nil
	}
	return lineCost{
		Gross:    int64(in.OrderedQty) * factor * in.UnitCostPrice,
		UnitCost: in.UnitCostPrice,
	}, nil
}

// lineNetSubtotal returns the NET extended line amount (gross − line discount)
// and the normalized discount type. discValue is minor units when FIXED, basis
// points (percent*100, so 12.5% = 1250) when PERCENT. The discount is clamped to
// [0, gross] so the net is never negative; PERCENT rounds half-up like PPN.
//
// When perItem is true, the discount applies to EACH item's cost (rounded per
// item) and is then × chosenQty, instead of to the whole line. chosenQty is the
// line qty in the purchasable unit (the pre-×factor value); perItemGross =
// gross/chosenQty is exact because gross is always a multiple of chosenQty:
// chosenQty × pack_cost_price, or chosenQty × factor × unitCost on a legacy line
// (see lineGross).
func lineNetSubtotal(gross int64, chosenQty int32, perItem bool, discType string, discValue int64) (net int64, normType string, err error) {
	if discValue < 0 {
		return 0, "", common.TokenError(connect.CodeInvalidArgument, "purchasing.discount_negative")
	}
	normType = discType
	if normType == "" {
		normType = discountFixed
	}
	if normType != discountFixed && normType != discountPercent {
		return 0, "", common.TokenError(connect.CodeInvalidArgument, "purchasing.discount_type_invalid")
	}
	if normType == discountPercent && discValue > 10000 { // 100.00%
		return 0, "", common.TokenError(connect.CodeInvalidArgument, "purchasing.discount_percent_range")
	}

	var disc int64
	if perItem && chosenQty > 0 {
		perItemGross := gross / int64(chosenQty) // exact: gross is a multiple of chosenQty
		var perItemDisc int64
		if normType == discountFixed {
			perItemDisc = discValue
		} else {
			perItemDisc = (perItemGross*discValue + 5000) / 10000 // round half up, per item
		}
		if perItemDisc > perItemGross {
			perItemDisc = perItemGross
		}
		disc = perItemDisc * int64(chosenQty)
	} else if normType == discountFixed {
		disc = discValue
	} else {
		disc = (gross*discValue + 5000) / 10000 // round half up
	}

	if disc < 0 {
		disc = 0
	}
	if disc > gross {
		disc = gross
	}
	return gross - disc, normType, nil
}

// computePOTotals computes PPN-exclusive purchase totals.
func computePOTotals(items []model.PurchaseOrderItem, cartDiscount int64, ppnEnabled bool, ppnRate int32) (subtotal, discount int64, effectiveRate int32, ppn, total int64) {
	for _, it := range items {
		subtotal += it.Subtotal
	}
	if cartDiscount < 0 {
		cartDiscount = 0
	}
	if cartDiscount > subtotal {
		cartDiscount = subtotal
	}
	dpp := subtotal - cartDiscount
	effectiveRate = ppnRate
	if effectiveRate <= 0 {
		effectiveRate = defaultPPNRate
	}
	if effectiveRate > 100 {
		effectiveRate = 100
	}
	if ppnEnabled {
		ppn = (dpp*int64(effectiveRate) + 50) / 100 // round to nearest rupiah
	}
	return subtotal, cartDiscount, effectiveRate, ppn, dpp + ppn
}

func (p *PurchaseOrders) lockByID(tx *gorm.DB, id string) (*model.PurchaseOrder, error) {
	if id == "" {
		return nil, connect.NewError(connect.CodeInvalidArgument, errors.New("id required"))
	}
	var po model.PurchaseOrder
	err := common.RowLock(tx).Where("id = ?", id).First(&po).Error
	if errors.Is(err, gorm.ErrRecordNotFound) {
		return nil, connect.NewError(connect.CodeNotFound, errors.New("purchase order not found"))
	}
	if err != nil {
		return nil, connect.NewError(connect.CodeInternal, err)
	}
	return &po, nil
}

func (p *PurchaseOrders) loadFull(ctx context.Context, id string) (*model.PurchaseOrder, error) {
	if id == "" {
		return nil, connect.NewError(connect.CodeInvalidArgument, errors.New("id required"))
	}
	var po model.PurchaseOrder
	err := p.db.WithContext(ctx).Preload("Items").Where("id = ?", id).First(&po).Error
	if errors.Is(err, gorm.ErrRecordNotFound) {
		return nil, connect.NewError(connect.CodeNotFound, errors.New("purchase order not found"))
	}
	if err != nil {
		return nil, connect.NewError(connect.CodeInternal, err)
	}
	return &po, nil
}

func parseDateMaybe(s string) (*time.Time, error) {
	s = strings.TrimSpace(s)
	if s == "" {
		return nil, nil
	}
	t, err := time.Parse("2006-01-02", s)
	if err != nil {
		return nil, fmt.Errorf("date must be YYYY-MM-DD: %w", err)
	}
	return &t, nil
}

func assignPONo(tx *gorm.DB, now time.Time) (string, error) {
	year := now.Year()
	var counter model.POCounter
	err := tx.Where("year = ?", year).First(&counter).Error
	if errors.Is(err, gorm.ErrRecordNotFound) {
		counter = model.POCounter{Year: year, LastSeq: 0}
		if err := tx.Create(&counter).Error; err != nil {
			return "", err
		}
	} else if err != nil {
		return "", err
	}
	if err := tx.Model(&model.POCounter{}).
		Where("year = ?", year).
		Update("last_seq", gorm.Expr("last_seq + 1")).Error; err != nil {
		return "", err
	}
	if err := tx.Where("year = ?", year).First(&counter).Error; err != nil {
		return "", err
	}
	return fmt.Sprintf("PO-%d-%04d", year, counter.LastSeq), nil
}

func assignReceiptNo(tx *gorm.DB, now time.Time) (string, error) {
	year := now.Year()
	var counter model.RcvCounter
	err := tx.Where("year = ?", year).First(&counter).Error
	if errors.Is(err, gorm.ErrRecordNotFound) {
		counter = model.RcvCounter{Year: year, LastSeq: 0}
		if err := tx.Create(&counter).Error; err != nil {
			return "", err
		}
	} else if err != nil {
		return "", err
	}
	if err := tx.Model(&model.RcvCounter{}).
		Where("year = ?", year).
		Update("last_seq", gorm.Expr("last_seq + 1")).Error; err != nil {
		return "", err
	}
	if err := tx.Where("year = ?", year).First(&counter).Error; err != nil {
		return "", err
	}
	return fmt.Sprintf("RCV-%d-%04d", year, counter.LastSeq), nil
}

func assignReturnNo(tx *gorm.DB, now time.Time) (string, error) {
	year := now.Year()
	var counter model.RtnCounter
	err := tx.Where("year = ?", year).First(&counter).Error
	if errors.Is(err, gorm.ErrRecordNotFound) {
		counter = model.RtnCounter{Year: year, LastSeq: 0}
		if err := tx.Create(&counter).Error; err != nil {
			return "", err
		}
	} else if err != nil {
		return "", err
	}
	if err := tx.Model(&model.RtnCounter{}).
		Where("year = ?", year).
		Update("last_seq", gorm.Expr("last_seq + 1")).Error; err != nil {
		return "", err
	}
	if err := tx.Where("year = ?", year).First(&counter).Error; err != nil {
		return "", err
	}
	return fmt.Sprintf("RTN-%d-%04d", year, counter.LastSeq), nil
}

// loadFull hydrates a purchase return with its items (Preload, no N+1).
func (p *PurchaseReturns) loadFull(ctx context.Context, id string) (*model.PurchaseReturn, error) {
	var ret model.PurchaseReturn
	err := p.db.WithContext(ctx).Preload("Items").Where("id = ?", id).First(&ret).Error
	if errors.Is(err, gorm.ErrRecordNotFound) {
		return nil, connect.NewError(connect.CodeNotFound, errors.New("purchase return not found"))
	}
	if err != nil {
		return nil, connect.NewError(connect.CodeInternal, err)
	}
	return &ret, nil
}

// enqueuePOChanged tells the analytic stock report that what po still has on its way may have changed
// (events.PurchaseOrderChanged), inside the caller's transaction. Every write to a PO's items, status or received
// quantities calls it; a repeat is harmless (the report books the difference from what it last booked).
func enqueuePOChanged(tx *gorm.DB, poID string) error {
	_, err := events.Enqueue(tx, events.TopicPurchaseOrderChanged, events.PurchaseOrderChanged{PurchaseOrderID: poID})
	return err
}

// recomputePOStatus inspects items and bumps po.status accordingly. Caller is
// inside a tx and the po row is locked. Every caller has just changed received
// quantities, so it also announces the PO to the stock report.
func recomputePOStatus(tx *gorm.DB, po *model.PurchaseOrder) error {
	if err := enqueuePOChanged(tx, po.ID); err != nil {
		return err
	}
	var items []model.PurchaseOrderItem
	if err := tx.Where("purchase_order_id = ?", po.ID).Find(&items).Error; err != nil {
		return err
	}
	allReceived := true
	anyReceived := false
	for _, it := range items {
		if it.ReceivedQty < it.OrderedQty {
			allReceived = false
		}
		if it.ReceivedQty > 0 {
			anyReceived = true
		}
	}
	var newStatus string
	switch {
	case allReceived && anyReceived:
		newStatus = poStatusReceived
	case anyReceived:
		newStatus = poStatusPartiallyReceived
	default:
		// Nothing currently received. The forward receive path never reaches
		// here (a receipt always raises received_qty); a purchase return that
		// gives back every received unit does, and reverts the PO to SENT.
		newStatus = poStatusSent
	}
	if po.Status == poStatusClosed {
		return nil
	}
	po.Status = newStatus
	return tx.Model(po).Update("status", newStatus).Error
}

// maybeCloseIfPaid: when paid >= ordered_total AND status == RECEIVED, mark CLOSED.
func maybeCloseIfPaid(tx *gorm.DB, po *model.PurchaseOrder) error {
	if po.Status == poStatusReceived && po.PaidAmount >= po.OrderedTotal && po.OrderedTotal > 0 {
		if err := enqueuePOChanged(tx, po.ID); err != nil {
			return err
		}
		now := time.Now()
		po.Status = poStatusClosed
		po.ClosedAt = &now
		return tx.Model(po).Updates(map[string]any{
			"status":    poStatusClosed,
			"closed_at": now,
		}).Error
	}
	return nil
}

// resolvePurchaseUnit returns the product's purchasable unit for the given unit
// id, or its base unit when unitID is empty.
func resolvePurchaseUnit(tx *gorm.DB, productID, unitID string) (*model.ProductUnit, error) {
	var u model.ProductUnit
	q := tx.Where("product_id = ? AND active", productID)
	if unitID != "" {
		q = q.Where("id = ? AND purchasable", unitID)
	} else {
		q = q.Where("is_base")
	}
	if err := q.First(&u).Error; err != nil {
		if errors.Is(err, gorm.ErrRecordNotFound) {
			return nil, connect.NewError(connect.CodeFailedPrecondition,
				errors.New("purchase unit not found or not purchasable"))
		}
		return nil, connect.NewError(connect.CodeInternal, err)
	}
	if u.Factor < 1 {
		u.Factor = 1
	}
	return &u, nil
}

// enrichList denormalizes display-only data onto a page of POs: product names
// for each ordered item, plus the most recent receipt's date + invoice number,
// plus warehouse names. Batched to avoid N+1.
func (p *PurchaseOrders) enrichList(ctx context.Context, orders []*purchasingifacev1.PurchaseOrder) error {
	if len(orders) == 0 {
		return nil
	}
	poIDs := make([]string, 0, len(orders))
	medIDSet := map[string]struct{}{}
	for _, po := range orders {
		poIDs = append(poIDs, po.Id)
		for _, it := range po.Items {
			if it.ProductId != "" {
				medIDSet[it.ProductId] = struct{}{}
			}
		}
	}

	// Product names + SKUs.
	if len(medIDSet) > 0 {
		medIDs := make([]string, 0, len(medIDSet))
		for id := range medIDSet {
			medIDs = append(medIDs, id)
		}
		type nameRow struct {
			ID   string `gorm:"column:id"`
			Name string `gorm:"column:name"`
			Sku  string `gorm:"column:sku"`
		}
		var names []nameRow
		if err := p.db.WithContext(ctx).Table("products").
			Select("id, name, sku").Where("id IN ?", medIDs).Scan(&names).Error; err != nil {
			return connect.NewError(connect.CodeInternal, err)
		}
		nameByID := make(map[string]string, len(names))
		skuByID := make(map[string]string, len(names))
		for _, n := range names {
			nameByID[n.ID] = n.Name
			skuByID[n.ID] = n.Sku
		}
		for _, po := range orders {
			for _, it := range po.Items {
				it.ProductName = nameByID[it.ProductId]
				it.ProductSku = skuByID[it.ProductId]
			}
		}
	}

	// Most recent receipt per PO (received_at + invoice_no).
	type rcvRow struct {
		PurchaseOrderID string    `gorm:"column:purchase_order_id"`
		ReceivedAt      time.Time `gorm:"column:received_at"`
		InvoiceNo       string    `gorm:"column:invoice_no"`
	}
	var rcvs []rcvRow
	if err := p.db.WithContext(ctx).
		Raw(`SELECT purchase_order_id, received_at, invoice_no FROM (
		        SELECT purchase_order_id, received_at, invoice_no,
		               ROW_NUMBER() OVER (PARTITION BY purchase_order_id ORDER BY received_at DESC, created_at DESC) AS rn
		        FROM purchase_receipts
		        WHERE purchase_order_id IN ?
		     ) t WHERE rn = 1`, poIDs).
		Scan(&rcvs).Error; err != nil {
		return connect.NewError(connect.CodeInternal, err)
	}
	type rcvInfo struct {
		at  int64
		inv string
	}
	rcvByPO := make(map[string]rcvInfo, len(rcvs))
	for _, r := range rcvs {
		rcvByPO[r.PurchaseOrderID] = rcvInfo{at: r.ReceivedAt.Unix(), inv: r.InvoiceNo}
	}
	for _, po := range orders {
		if info, ok := rcvByPO[po.Id]; ok {
			po.ReceivedAt = info.at
			if po.InvoiceNo == "" {
				po.InvoiceNo = info.inv
			}
		}
	}

	// Warehouse names.
	whIDSet := map[string]struct{}{}
	for _, po := range orders {
		if po.WarehouseId != "" {
			whIDSet[po.WarehouseId] = struct{}{}
		}
	}
	if len(whIDSet) > 0 {
		whIDs := make([]string, 0, len(whIDSet))
		for id := range whIDSet {
			whIDs = append(whIDs, id)
		}
		type whRow struct {
			ID   string `gorm:"column:id"`
			Name string `gorm:"column:name"`
		}
		var rows []whRow
		if err := p.db.WithContext(ctx).Table("warehouses").
			Select("id, name").Where("id IN ?", whIDs).Scan(&rows).Error; err != nil {
			return connect.NewError(connect.CodeInternal, err)
		}
		byID := make(map[string]string, len(rows))
		for _, r := range rows {
			byID[r.ID] = r.Name
		}
		for _, po := range orders {
			po.WarehouseName = byID[po.WarehouseId]
		}
	}
	return nil
}

// poFilterArgs is the ListPurchaseOrders filter set. It exists so
// GetPurchaseOrdersSummary can narrow by exactly the same predicates: the stat
// row sits above the list and must always describe the same set of orders.
// Mirrors applySaleFilters shared by ListSales / GetSalesSummary on /orders.
// manufacturerRef turns a possibly-empty id into the nullable column value:
// "" means no pabrik was recorded, which is NULL, not an empty string the FK
// would reject.
func manufacturerRef(id string) *string {
	id = strings.TrimSpace(id)
	if id == "" {
		return nil
	}
	return &id
}

type poFilterArgs struct {
	WarehouseID     string
	Status          purchasingifacev1.POStatus
	SupplierID      string
	OnlyOutstanding bool
	Query           string
	FromUnix        int64
	ToUnix          int64
	DateField       string // "created" | "received"
	ManufacturerID  string // orders with at least one line from this pabrik
	NeedsAction     bool   // "Perlu tindakan": see needsActionWhere
}

// needsActionWhere is the "Perlu tindakan" predicate: an order still waiting
// on the shop -- a draft to send, goods to receive (sent or partly received),
// or a received order with money still owed. A received order that is paid
// closes by itself (maybeCloseIfPaid), so RECEIVED with nothing owed only
// happens through returns; it does not need action.
const needsActionWhere = "(status IN ? OR (status = ? AND ordered_total > paid_amount + returned_amount))"

func needsActionArgs() []any {
	return []any{
		[]string{poStatusDraft, poStatusSent, poStatusPartiallyReceived},
		poStatusReceived,
	}
}

// applyPOFilters narrows a purchase_orders query by f. Column names are left
// unqualified so the same closure works on Model(&model.PurchaseOrder{}) and on
// a Table("purchase_orders").Select("id") sub-select.
func (p *PurchaseOrders) applyPOFilters(q *gorm.DB, f poFilterArgs) *gorm.DB {
	q = q.Where("warehouse_id = ?", f.WarehouseID)
	if statusStr := poStatusToString(f.Status); statusStr != "" {
		q = q.Where("status = ?", statusStr)
	}
	if f.NeedsAction {
		q = q.Where(needsActionWhere, needsActionArgs()...)
	}
	if f.SupplierID != "" {
		q = q.Where("supplier_id = ?", f.SupplierID)
	}
	// Pabrik is a LINE-level fact, so an order matches when any of its lines
	// does -- the same id-IN-subquery shape the text search uses. Shared by
	// ListPurchaseOrders and GetPurchaseOrdersSummary through this closure, so
	// the stat row can never describe a different set than the table under it.
	if f.ManufacturerID != "" {
		sub := p.db.Table("purchase_order_items").
			Select("purchase_order_id").
			Where("manufacturer_id = ?", f.ManufacturerID)
		q = q.Where("id IN (?)", sub)
	}
	if f.OnlyOutstanding {
		q = q.Where("status NOT IN ?", []string{poStatusVoided, poStatusDraft}).
			Where("ordered_total > paid_amount + returned_amount")
	}
	if query := strings.TrimSpace(f.Query); query != "" {
		pattern := "%" + query + "%"
		sub := p.db.Table("purchase_orders AS po").
			Select("po.id").
			Joins("JOIN suppliers s ON s.id = po.supplier_id").
			Joins("LEFT JOIN purchase_order_items poi ON poi.purchase_order_id = po.id").
			Joins("LEFT JOIN products m ON m.id = poi.product_id").
			Where("po.po_no "+common.LikeOp(p.db)+" ? OR s.name "+common.LikeOp(p.db)+" ? OR s.code "+common.LikeOp(p.db)+" ? OR m.name "+common.LikeOp(p.db)+" ?",
				pattern, pattern, pattern, pattern)
		q = q.Where("id IN (?)", sub)
	}
	if f.FromUnix > 0 || f.ToUnix > 0 {
		if f.DateField == "received" {
			sub := p.db.Table("purchase_receipts").Select("purchase_order_id")
			if f.FromUnix > 0 {
				sub = sub.Where("received_at >= ?", time.Unix(f.FromUnix, 0))
			}
			if f.ToUnix > 0 {
				sub = sub.Where("received_at < ?", time.Unix(f.ToUnix, 0))
			}
			q = q.Where("id IN (?)", sub)
		} else {
			if f.FromUnix > 0 {
				q = q.Where("created_at >= ?", time.Unix(f.FromUnix, 0))
			}
			if f.ToUnix > 0 {
				q = q.Where("created_at < ?", time.Unix(f.ToUnix, 0))
			}
		}
	}
	return q
}

// attachExpirySources sets each receipt line's expiry_source from its LOT, in
// one query for the whole response. The receipt keeps its own copy of the
// expiry date but not of the source, and the source is what tells the
// no-expiry placeholder apart from a real date — without it the delivery table
// printed "31 Dec 2099". Read live, so a later correction shows here too. A line
// whose lot is gone (cancelled receipt) stays UNSPECIFIED.
func attachExpirySources(ctx context.Context, db *gorm.DB, receipts ...*purchasingifacev1.PurchaseReceipt) error {
	var ids []string
	for _, r := range receipts {
		for _, it := range r.Items {
			if it.BatchId != "" {
				ids = append(ids, it.BatchId)
			}
		}
	}
	if len(ids) == 0 {
		return nil
	}
	var rows []struct {
		ID           string `gorm:"column:id"`
		ExpirySource string `gorm:"column:expiry_source"`
	}
	if err := db.WithContext(ctx).Model(&model.Batch{}).
		Select("id, expiry_source").Where("id IN ?", ids).Scan(&rows).Error; err != nil {
		return err
	}
	src := make(map[string]inventoryifacev1.ExpirySource, len(rows))
	for _, r := range rows {
		src[r.ID] = inventoryifacev1.ExpirySource(common.ExpirySourceToWire(r.ExpirySource))
	}
	for _, r := range receipts {
		for _, it := range r.Items {
			if s, ok := src[it.BatchId]; ok {
				it.ExpirySource = s
			}
		}
	}
	return nil
}

func (p *PurchaseReceipts) loadFull(ctx context.Context, id string) (*model.PurchaseReceipt, error) {
	if id == "" {
		return nil, connect.NewError(connect.CodeInvalidArgument, errors.New("id required"))
	}
	var r model.PurchaseReceipt
	err := p.db.WithContext(ctx).Preload("Items").Where("id = ?", id).First(&r).Error
	if errors.Is(err, gorm.ErrRecordNotFound) {
		return nil, connect.NewError(connect.CodeNotFound, errors.New("receipt not found"))
	}
	if err != nil {
		return nil, connect.NewError(connect.CodeInternal, err)
	}
	return &r, nil
}
