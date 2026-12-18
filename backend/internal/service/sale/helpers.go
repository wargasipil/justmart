package sale

import (
	"context"
	"errors"
	"fmt"
	"strings"
	"time"

	"connectrpc.com/connect"
	"gorm.io/gorm"

	posifacev1 "github.com/justmart/backend/gen/pos_iface/v1"
	"github.com/justmart/backend/internal/auth"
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
			return "", connect.NewError(connect.CodeInvalidArgument,
				errors.New("can only view own sales"))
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
	if statusStr := saleStatusToString(f.status); statusStr != "" {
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
	for _, sl := range sales {
		sl.CustomerName = custNames[sl.CustomerId]
		for _, it := range sl.Items {
			it.ProductName = medNames[it.ProductId]
		}
	}
	return nil
}

func (s *SaleService) draftForUpdate(tx *gorm.DB, id string) (*model.Sale, error) {
	if id == "" {
		return nil, connect.NewError(connect.CodeInvalidArgument, errors.New("sale_id required"))
	}
	var sale model.Sale
	err := common.RowLock(tx).Where("id = ?", id).First(&sale).Error
	if errors.Is(err, gorm.ErrRecordNotFound) {
		return nil, common.TokenError(connect.CodeNotFound, "sale.not_found")
	}
	if err != nil {
		return nil, connect.NewError(connect.CodeInternal, err)
	}
	// A COMPLETED / VOIDED sale is frozen. POS reads this token (and
	// sale.not_found above) to replace a dead draft with a fresh one.
	if sale.Status != saleStatusDraft {
		return nil, common.TokenError(connect.CodeFailedPrecondition, "sale.not_draft")
	}
	return &sale, nil
}

func (s *SaleService) loadFull(ctx context.Context, id string) (*model.Sale, error) {
	if id == "" {
		return nil, connect.NewError(connect.CodeInvalidArgument, errors.New("sale_id required"))
	}
	var sale model.Sale
	err := s.db.WithContext(ctx).Preload("Items").
		Preload("Tenders", func(q *gorm.DB) *gorm.DB { return q.Order("sort_order") }).
		Where("id = ?", id).First(&sale).Error
	if errors.Is(err, gorm.ErrRecordNotFound) {
		return nil, common.TokenError(connect.CodeNotFound, "sale.not_found")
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
		return 0, "", common.TokenError(connect.CodeInvalidArgument, "sale.discount_negative")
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
			return 0, "", common.TokenError(connect.CodeInvalidArgument, "sale.discount_percent_range")
		}
		amount = (base*value + 5000) / 10000 // round half up
	default:
		return 0, "", common.TokenError(connect.CodeInvalidArgument, "sale.discount_type_invalid")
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
func resolveSellUnit(tx *gorm.DB, productID, unitID string) (*model.ProductUnit, error) {
	var u model.ProductUnit
	q := tx.Where("product_id = ? AND active", productID)
	if unitID != "" {
		q = q.Where("id = ? AND sellable", unitID)
	} else {
		q = q.Where("is_base")
	}
	if err := q.First(&u).Error; err != nil {
		if errors.Is(err, gorm.ErrRecordNotFound) {
			return nil, connect.NewError(connect.CodeFailedPrecondition,
				errors.New("selling unit not found or not sellable"))
		}
		return nil, connect.NewError(connect.CodeInternal, err)
	}
	if u.Factor < 1 {
		u.Factor = 1
	}
	return &u, nil
}
