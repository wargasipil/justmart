package sale

import (
	"context"
	"errors"
	"fmt"
	"strings"
	"time"

	"connectrpc.com/connect"
	"gorm.io/gorm"

	errorifacev1 "github.com/justmart/backend/gen/error_iface/v1"
	posifacev1 "github.com/justmart/backend/gen/pos_iface/v1"
	"github.com/justmart/backend/internal/auth"
	"github.com/justmart/backend/internal/errs"
	"github.com/justmart/backend/internal/kitchen"
	"github.com/justmart/backend/internal/model"
	"github.com/justmart/backend/internal/service/common"
)

// resolveCashierFilter returns the cashier_user_id to filter ListSales /
// GetSalesSummary by, derived from the authenticated caller (never trusted from
// the client alone). OWNER/PHARMACIST may filter to any cashier (empty = all);
// CASHIER/APOTEKER are forced to their own id and may not request another's.
func resolveCashierFilter(caller auth.Principal, requested string) (string, error) {
	switch caller.Role {
	case "OWNER", "PHARMACIST":
		return requested, nil // "" = all warehouse sales, set = that cashier
	default: // CASHIER, APOTEKER
		if requested != "" && requested != caller.UserID {
			return "", errs.Common(connect.CodeInvalidArgument, "sale.not_own", notAllowed("view_sales"))
		}
		return caller.UserID, nil
	}
}

// saleFilter is the order-history filter shared by ListSales and
// GetSalesSummary so the paginated list and its summary always agree.
type saleFilter struct {
	warehouseID   string // the active warehouse ("" = all); ignored when customerID is set
	fromUnix      int64
	toUnix        int64
	status        posifacev1.SaleStatus
	query         string
	cashierID     string // the effective filter from resolveCashierFilter ("" = all cashiers)
	paymentStatus posifacev1.SalePaymentStatus
	customerID    string // one customer's sales, across warehouses
	// Pesanan in a restaurant (card R10): one order type, and the open orders
	// (a DRAFT sent unpaid or on a table) in place of the status filter.
	orderType  posifacev1.OrderType
	openOrders bool
}

// applySaleFilters applies the order-history filters (date range, status,
// cashier scope, free-text search, payment status, customer). The caller's
// query root must be `sales`.
func (s *SaleService) applySaleFilters(q *gorm.DB, f saleFilter) *gorm.DB {
	if f.customerID != "" {
		q = q.Where("customer_id = ?", f.customerID)
	} else if f.warehouseID != "" {
		q = q.Where("warehouse_id = ?", f.warehouseID)
	}
	if f.fromUnix > 0 {
		q = q.Where("created_at >= ?", time.Unix(f.fromUnix, 0))
	}
	if f.toUnix > 0 {
		q = q.Where("created_at < ?", time.Unix(f.toUnix, 0))
	}
	if ot, ok := orderTypeToString(f.orderType); ok {
		q = q.Where("order_type = ?", ot)
	}
	if f.openOrders {
		q = q.Where("status = ? AND (sent_at IS NOT NULL OR table_id IS NOT NULL)", saleStatusDraft)
	} else if statusStr := saleStatusToString(f.status); statusStr != "" {
		q = q.Where("status = ?", statusStr)
	} else {
		// "All" in order history means finalized orders only — in-progress
		// carts (DRAFT) are never shown in history or its summary.
		q = q.Where("status <> ?", saleStatusDraft)
	}
	q = applyPaymentStatus(q, f.paymentStatus, localToday(time.Now()))
	if f.cashierID != "" {
		q = q.Where("cashier_user_id = ?", f.cashierID)
	}
	if qstr := strings.TrimSpace(f.query); qstr != "" {
		pattern := "%" + qstr + "%"
		sub := s.db.Table("sales AS s").Select("s.id").
			Joins("LEFT JOIN customers c ON c.id = s.customer_id").
			Joins("LEFT JOIN sale_items si ON si.sale_id = s.id").
			Joins("LEFT JOIN products m ON m.id = si.product_id").
			Where("s.sale_no "+common.LikeOp(s.db)+" ? OR c.name "+common.LikeOp(s.db)+" ? OR m.name "+common.LikeOp(s.db)+" ?", pattern, pattern, pattern)
		q = q.Where("id IN (?)", sub)
	}
	return q
}

// enrichSaleNames denormalizes customer + product names onto a page of sales
// for the order-history list (two batched queries, no N+1).
func (s *SaleService) enrichSaleNames(ctx context.Context, sales []*posifacev1.Sale) error {
	if len(sales) == 0 {
		return nil
	}
	custIDSet := map[string]struct{}{}
	medIDSet := map[string]struct{}{}
	for _, sl := range sales {
		if sl.CustomerId != "" {
			custIDSet[sl.CustomerId] = struct{}{}
		}
		for _, it := range sl.Items {
			if it.ProductId != "" {
				medIDSet[it.ProductId] = struct{}{}
			}
		}
	}
	nameByID := func(table string, idset map[string]struct{}) (map[string]string, error) {
		out := map[string]string{}
		if len(idset) == 0 {
			return out, nil
		}
		ids := make([]string, 0, len(idset))
		for id := range idset {
			ids = append(ids, id)
		}
		type row struct {
			ID   string `gorm:"column:id"`
			Name string `gorm:"column:name"`
		}
		var rows []row
		if err := s.db.WithContext(ctx).Table(table).Select("id, name").
			Where("id IN ?", ids).Scan(&rows).Error; err != nil {
			return nil, connect.NewError(connect.CodeInternal, err)
		}
		for _, r := range rows {
			out[r.ID] = r.Name
		}
		return out, nil
	}
	custNames, err := nameByID("customers", custIDSet)
	if err != nil {
		return err
	}
	medNames, err := nameByID("products", medIDSet)
	if err != nil {
		return err
	}
	// Meja (card R7): the table's and the Pelayan's names.
	tableIDSet := map[string]struct{}{}
	waiterIDSet := map[string]struct{}{}
	for _, sl := range sales {
		if sl.TableId != "" {
			tableIDSet[sl.TableId] = struct{}{}
		}
		if sl.WaiterUserId != "" {
			waiterIDSet[sl.WaiterUserId] = struct{}{}
		}
	}
	tableNames, err := nameByID("dining_tables", tableIDSet)
	if err != nil {
		return err
	}
	waiterNames, err := nameByID("users", waiterIDSet)
	if err != nil {
		return err
	}
	// Dapur (card R8): Di dapur / Siap / Diantar, from the orders' tickets.
	saleIDs := make([]string, 0, len(sales))
	for _, sl := range sales {
		saleIDs = append(saleIDs, sl.Id)
	}
	tracks, err := kitchen.Tracks(s.db.WithContext(ctx), saleIDs)
	if err != nil {
		return connect.NewError(connect.CodeInternal, err)
	}
	for _, sl := range sales {
		var served *time.Time
		if sl.ServedAt > 0 {
			t := time.Unix(sl.ServedAt, 0)
			served = &t
		}
		sl.KitchenStatus = KitchenStatusToProto(kitchen.StatusFrom(tracks[sl.Id], served))
	}
	for _, sl := range sales {
		sl.CustomerName = custNames[sl.CustomerId]
		sl.TableName = tableNames[sl.TableId]
		sl.WaiterName = waiterNames[sl.WaiterUserId]
		for _, it := range sl.Items {
			it.ProductName = medNames[it.ProductId]
		}
	}
	return nil
}

// RecomputeTotals re-derives a DRAFT sale's totals from its lines (exported
// for TableService: Pisah bill / Gabung meja move lines between bills).
func RecomputeTotals(tx *gorm.DB, saleID string) error { return recomputeSaleTotals(tx, saleID) }

// BillsProto loads the given sales with their lines, options and paid parts,
// in the order given, as the API returns them (names filled). Used by
// TableService for a table's bills.
func (s *SaleService) BillsProto(ctx context.Context, ids []string) ([]*posifacev1.Sale, error) {
	if len(ids) == 0 {
		return []*posifacev1.Sale{}, nil
	}
	var rows []model.Sale
	if err := withItems(s.db.WithContext(ctx)).
		Preload("Tenders", func(q *gorm.DB) *gorm.DB { return q.Order("sort_order") }).
		Where("id IN ?", ids).Find(&rows).Error; err != nil {
		return nil, connect.NewError(connect.CodeInternal, err)
	}
	byID := make(map[string]*model.Sale, len(rows))
	for i := range rows {
		byID[rows[i].ID] = &rows[i]
	}
	out := make([]*posifacev1.Sale, 0, len(ids))
	for _, id := range ids {
		if r, ok := byID[id]; ok {
			out = append(out, saleToProto(r))
		}
	}
	if err := s.enrichSaleNames(ctx, out); err != nil {
		return nil, err
	}
	return out, nil
}

func notAllowed(action string) *errorifacev1.CommonErr {
	return &errorifacev1.CommonErr{Error: &errorifacev1.CommonErr_NotAllowed{NotAllowed: &errorifacev1.NotAllowedErr{Action: action}}}
}

func (s *SaleService) draftForUpdate(tx *gorm.DB, id string) (*model.Sale, error) {
	if id == "" {
		return nil, errSaleIDRequired()
	}
	var sale model.Sale
	err := common.RowLock(tx).Where("id = ?", id).First(&sale).Error
	if errors.Is(err, gorm.ErrRecordNotFound) {
		return nil, errSaleNotFound(id)
	}
	if err != nil {
		return nil, connect.NewError(connect.CodeInternal, err)
	}
	// A COMPLETED / VOIDED sale is frozen. POS reads this token (and
	// sale.not_found above) to replace a dead draft with a fresh one.
	if sale.Status != saleStatusDraft {
		return nil, errNotDraft(&sale)
	}
	// Bagi rata (card R7): once a part of the bill is paid, the bill is
	// frozen (its parts were worked out from this total); the rest is paid
	// with PayBillPart.
	if sale.SplitParts > 0 {
		paid, err := paidParts(tx, sale.ID)
		if err != nil {
			return nil, connect.NewError(connect.CodeInternal, err)
		}
		if paid > 0 {
			return nil, errBillPartPaid(paid, sale.SplitParts)
		}
	}
	return &sale, nil
}

// draftForWrite is draftForUpdate for the RPCs a Pelayan may call (AddItem,
// quantities, options, SendSale): a Pelayan works only on a table's bill
// (Meja, card R7), never on the till's own cart.
func (s *SaleService) draftForWrite(ctx context.Context, tx *gorm.DB, id string) (*model.Sale, error) {
	sale, err := s.draftForUpdate(tx, id)
	if err != nil {
		return nil, err
	}
	if p, ok := auth.PrincipalFromContext(ctx); ok && p.Role == common.RoleWaiter && sale.TableID == nil {
		return nil, errs.NotAllowed("sale.waiter_table_only", "edit_counter_sale")
	}
	return sale, nil
}

// paidParts counts the parts of a Bagi rata bill already paid.
func paidParts(tx *gorm.DB, saleID string) (int64, error) {
	var n int64
	err := tx.Model(&model.SaleTender{}).Where("sale_id = ? AND part_no > 0", saleID).Count(&n).Error
	return n, err
}

func (s *SaleService) loadFull(ctx context.Context, id string) (*model.Sale, error) {
	if id == "" {
		return nil, errSaleIDRequired()
	}
	var sale model.Sale
	err := withItems(s.db.WithContext(ctx)).
		Preload("Tenders", func(q *gorm.DB) *gorm.DB { return q.Order("sort_order") }).
		Where("id = ?", id).First(&sale).Error
	if errors.Is(err, gorm.ErrRecordNotFound) {
		return nil, errSaleNotFound(id)
	}
	if err != nil {
		return nil, connect.NewError(connect.CodeInternal, err)
	}
	return &sale, nil
}

// fullToProto converts a loadFull sale, with the payments received on it.
// fullToProto is the whole sale for one-sale reads and the finishing writes
// (GetSale, CompleteSale, RefundSale, ReceiveSalePayment): the customer and
// product names the list carries too (an order page and a receipt need them),
// and a credit sale's payments.
func (s *SaleService) fullToProto(ctx context.Context, sale *model.Sale) (*posifacev1.Sale, error) {
	out := saleToProto(sale)
	if err := s.enrichSaleNames(ctx, []*posifacev1.Sale{out}); err != nil {
		return nil, err
	}
	if !sale.IsCredit {
		return out, nil
	}
	pays, err := loadSalePayments(s.db.WithContext(ctx), sale.ID)
	if err != nil {
		return nil, connect.NewError(connect.CodeInternal, err)
	}
	for i := range pays[sale.ID] {
		out.Payments = append(out.Payments, salePaymentToProto(&pays[sale.ID][i]))
	}
	return out, nil
}

const (
	discountFixed   = "FIXED"
	discountPercent = "PERCENT"
)

// resolveDiscount returns the RESOLVED discount amount (minor units) off `base`
// and the normalized discount type. value is minor units when FIXED, basis points
// (percent*100, so 12.5% = 1250) when PERCENT. The amount is clamped to [0, base]
// so the net is never negative; PERCENT rounds half-up like PPN. Mirrors the
// purchasing module's lineNetSubtotal so the two domains stay consistent.
func resolveDiscount(base int64, discType string, value int64) (amount int64, normType string, err error) {
	if value < 0 {
		return 0, "", errDiscountNegative()
	}
	normType = discType
	if normType == "" {
		normType = discountFixed
	}
	switch normType {
	case discountFixed:
		amount = value
	case discountPercent:
		if value > 10000 { // 100.00%
			return 0, "", errDiscountPercentRange()
		}
		amount = (base*value + 5000) / 10000 // round half up
	default:
		return 0, "", errDiscountTypeInvalid()
	}
	if amount < 0 {
		amount = 0
	}
	if amount > base {
		amount = base
	}
	return amount, normType, nil
}

func recomputeSaleTotals(tx *gorm.DB, saleID string) error {
	var subtotal int64
	if err := tx.Model(&model.SaleItem{}).
		Where("sale_id = ?", saleID).
		Select("COALESCE(SUM(line_total), 0)").
		Scan(&subtotal).Error; err != nil {
		return connect.NewError(connect.CodeInternal, err)
	}
	var current model.Sale
	if err := tx.Where("id = ?", saleID).First(&current).Error; err != nil {
		return connect.NewError(connect.CodeInternal, err)
	}
	// Resolve the cart-level discount off the items subtotal (PERCENT re-resolves
	// as the subtotal changes). The resolved amount is persisted to cart_discount
	// so analytics / order-history read it unchanged.
	cartDiscount, _, err := resolveDiscount(subtotal, current.CartDiscountType, current.CartDiscountValue)
	if err != nil {
		return err
	}
	// total = items subtotal − cart discount + biaya jasa (service fee). The fee
	// is a sale-level charge snapshotted from the attached resep (editable at POS).
	//
	// Restaurant service charge ("Servis", card R3): the current setting's
	// rate over the bill after discounts, the biaya jasa left out. Re-read on
	// every recompute, so a DRAFT follows the setting and CompleteSale (which
	// recomputes last) freezes the rate it was paid at. 0 outside a restaurant.
	bp, err := common.EffectiveServiceChargeBP(tx.Statement.Context, tx)
	if err != nil {
		return connect.NewError(connect.CodeInternal, err)
	}
	// An ojol order (card R9) is not served at the shop: no service charge.
	if current.OrderType == orderTypeOjol {
		bp = 0
	}
	serviceCharge := common.ServiceChargeOf(subtotal-cartDiscount, bp)
	total := subtotal - cartDiscount + serviceCharge + current.BiayaJasa
	if total < 0 {
		total = 0
	}
	return tx.Model(&current).Updates(map[string]any{
		"subtotal":          subtotal,
		"cart_discount":     cartDiscount,
		"service_charge_bp": bp,
		"service_charge":    serviceCharge,
		"total":             total,
	}).Error
}

func assignSaleNo(tx *gorm.DB, now time.Time) (string, error) {
	year := now.Year()
	var counter model.SaleNoCounter
	err := tx.Where("year = ?", year).First(&counter).Error
	if errors.Is(err, gorm.ErrRecordNotFound) {
		counter = model.SaleNoCounter{Year: year, LastSeq: 0}
		if err := tx.Create(&counter).Error; err != nil {
			return "", err
		}
	} else if err != nil {
		return "", err
	}
	if err := tx.Model(&model.SaleNoCounter{}).
		Where("year = ?", year).
		Update("last_seq", gorm.Expr("last_seq + 1")).Error; err != nil {
		return "", err
	}
	if err := tx.Where("year = ?", year).First(&counter).Error; err != nil {
		return "", err
	}
	return fmt.Sprintf("INV-%d-%04d", year, counter.LastSeq), nil
}

// resolveSellUnit returns the product's selling unit for the given unit id, or
// its base unit when unitID is empty. Errors if the unit isn't sellable/active.
func resolveSellUnit(tx *gorm.DB, p *model.Product, unitID string) (*model.ProductUnit, error) {
	var u model.ProductUnit
	q := tx.Where("product_id = ? AND active", p.ID)
	if unitID != "" {
		q = q.Where("id = ? AND sellable", unitID)
	} else {
		q = q.Where("is_base")
	}
	if err := q.First(&u).Error; err != nil {
		if errors.Is(err, gorm.ErrRecordNotFound) {
			return nil, saleErr(connect.CodeFailedPrecondition, "sale.unit_not_sellable", &posifacev1.SaleServiceErr{
				Error: &posifacev1.SaleServiceErr_UnitNotSellable{UnitNotSellable: &posifacev1.UnitNotSellableErr{
					ProductId: p.ID, ProductName: p.Name, UnitId: unitID,
				}},
			})
		}
		return nil, connect.NewError(connect.CodeInternal, err)
	}
	if u.Factor < 1 {
		u.Factor = 1
	}
	return &u, nil
}
