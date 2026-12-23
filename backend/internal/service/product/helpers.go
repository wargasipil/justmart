package product

import (
	"context"
	"errors"
	"strings"
	"time"

	"connectrpc.com/connect"
	"gorm.io/gorm"

	errorifacev1 "github.com/justmart/backend/gen/error_iface/v1"
	inventoryifacev1 "github.com/justmart/backend/gen/inventory_iface/v1"
	"github.com/justmart/backend/internal/auth"
	"github.com/justmart/backend/internal/errs"
	"github.com/justmart/backend/internal/model"
	"github.com/justmart/backend/internal/service/common"
)

func (s *ProductService) load(ctx context.Context, id string) (*model.Product, error) {
	if id == "" {
		return nil, errs.Required("product.required", "id")
	}
	var med model.Product
	err := s.db.WithContext(ctx).Where("id = ?", id).First(&med).Error
	if errors.Is(err, gorm.ErrRecordNotFound) {
		return nil, errs.NotFound("product.not_found", "product", id, "")
	}
	if err != nil {
		return nil, connect.NewError(connect.CodeInternal, err)
	}
	return &med, nil
}

// productFilters is the filter set shared by ListProducts and
// GetProductsSummary. The two MUST describe the same rows — a stat row that
// counts a different set than the table under it is worse than no stat row —
// so the predicate lives here once rather than as a closure in each handler.
type productFilters struct {
	includeInactive bool
	onlyArchived    bool
	query           string
	opnameBefore    string // YYYY-MM-DD, already validated
	categoryID      string // a category; matches it AND its sub-categories
	kind            string // a stored product kind; "" = every kind
	warehouseID     string
}

// parseProductFilters validates the request-shaped filter values and resolves
// the active warehouse the opname predicate is scoped to.
func parseProductFilters(
	ctx context.Context,
	db *gorm.DB,
	caller auth.Principal,
	includeInactive, onlyArchived bool,
	query, opnameBefore, categoryID string,
	kind inventoryifacev1.ProductKind,
) (productFilters, error) {
	f := productFilters{
		includeInactive: includeInactive,
		onlyArchived:    onlyArchived,
		query:           strings.TrimSpace(query),
		opnameBefore:    strings.TrimSpace(opnameBefore),
		categoryID:      strings.TrimSpace(categoryID),
		kind:            kindFilter(kind),
	}
	if f.opnameBefore != "" {
		if _, err := time.Parse(common.DateLayout, f.opnameBefore); err != nil {
			return f, errs.Invalid("product.opname_before_invalid",
				&errorifacev1.InvalidFieldErr{Field: "opname_before", Rule: "date", Value: f.opnameBefore})
		}
	}
	// Resolved once: both the opname predicate and the downstream stock reads
	// use the same warehouse.
	warehouseID, err := common.ResolveWarehouse(ctx, db, caller)
	if err != nil {
		return f, err
	}
	f.warehouseID = warehouseID
	return f, nil
}

// apply narrows a query over `products` (aliased or not — the opname EXISTS
// correlates on the table name, matching how ListProducts scans model.Product).
func (f productFilters) apply(q *gorm.DB) *gorm.DB {
	if f.onlyArchived {
		q = q.Where("active = ?", false)
	} else if !f.includeInactive {
		q = q.Where("active = ?", true)
	}
	if f.query != "" {
		pattern := "%" + f.query + "%"
		q = q.Where("name "+common.LikeOp(q)+" ? OR sku "+common.LikeOp(q)+" ?", pattern, pattern)
	}
	if f.categoryID != "" {
		// A group's page lists its own products AND its sub-categories'
		// (two levels only, so one sub-select reaches every descendant).
		q = q.Where("(category_id = ? OR category_id IN (SELECT id FROM categories WHERE parent_id = ?))",
			f.categoryID, f.categoryID)
	}
	if f.kind != "" {
		q = q.Where("product_kind = ?", f.kind)
	}
	if f.opnameBefore != "" {
		// "Last opname < before OR never counted" = "no completed opname
		// session with completed_at >= before touched this product in the
		// active warehouse". Inverted EXISTS keeps both branches.
		q = q.Where(`NOT EXISTS (
			SELECT 1 FROM stocktake_sessions ss
			JOIN stocktake_lines sl ON sl.session_id = ss.id
			JOIN batches b ON b.id = sl.batch_id
			WHERE ss.warehouse_id = ?
			  AND ss.status = 'COMPLETED'
			  AND ss.completed_at >= ?
			  AND sl.counted_qty IS NOT NULL
			  AND b.product_id = products.id
		)`, f.warehouseID, f.opnameBefore)
	}
	return q
}

// matchingIDs returns the ids of every product the filters select. The summary
// aggregates over this set; it is unbounded on purpose (the whole catalog is
// the point) but only ids are materialized.
func (f productFilters) matchingIDs(ctx context.Context, db *gorm.DB) ([]string, error) {
	var ids []string
	if err := f.apply(db.WithContext(ctx).Model(&model.Product{})).
		Pluck("id", &ids).Error; err != nil {
		return nil, connect.NewError(connect.CodeInternal, err)
	}
	return ids, nil
}

func productToProto(m *model.Product) *inventoryifacev1.Product {
	// 0 = no picture. Set here rather than in an enrich pass so EVERY product
	// read carries it — the list, POS search and detail all key their image
	// fetch off this marker.
	var imageAt int64
	if m.ImageUpdatedAt != nil {
		imageAt = m.ImageUpdatedAt.Unix()
	}
	return &inventoryifacev1.Product{
		Id:                   m.ID,
		Sku:                  m.SKU,
		Name:                 m.Name,
		Unit:                 m.Unit,
		UnitPrice:            m.UnitPrice,
		PrescriptionRequired: m.PrescriptionRequired,
		Active:               m.Active,
		CreatedAt:            m.CreatedAt.Unix(),
		ImageUpdatedAt:       imageAt,
		ManufacturerId:       derefString(m.ManufacturerID),
		CategoryId:           derefString(m.CategoryID),
		ExpiryDefault:        expiryDefaultToProto(m.ExpiryDefault),
		ExpiryDefaultMonths:  m.ExpiryDefaultMonths,
		Kind:                 kindToProto(m.ProductKind),
		MinStock:             m.MinStock,
		SoldOut:              m.SoldOut,
		SellDays:             m.SellDays,
		SellFrom:             m.SellFrom,
		SellUntil:            m.SellUntil,
	}
}

func derefString(p *string) string {
	if p == nil {
		return ""
	}
	return *p
}

// manufacturerRef turns the wire's string into the column's nullable form: ""
// means "no manufacturer" and must be stored as NULL, not as an empty string
// that would violate the FK. On update this is also how the link is CLEARED.
func manufacturerRef(id string) *string {
	id = strings.TrimSpace(id)
	if id == "" {
		return nil
	}
	return &id
}

func productUnitToProto(u *model.ProductUnit) *inventoryifacev1.ProductUnit {
	return &inventoryifacev1.ProductUnit{
		Id:          u.ID,
		ProductId:   u.ProductID,
		Name:        u.Name,
		Factor:      u.Factor,
		IsBase:      u.IsBase,
		SellPrice:   u.SellPrice,
		Sellable:    u.Sellable,
		Purchasable: u.Purchasable,
		SortOrder:   int32(u.SortOrder),
		Active:      u.Active,
	}
}

// productPriceTierToProto mirrors productpricetier.toProto — the tier is hydrated
// onto Product here so POS gets the ladder without a second RPC.
func productPriceTierToProto(t *model.ProductPriceTier) *inventoryifacev1.ProductPriceTier {
	factor := t.UnitFactor
	if factor < 1 {
		factor = 1
	}
	return &inventoryifacev1.ProductPriceTier{
		Id:            t.ID,
		ProductId:     t.ProductID,
		ProductUnitId: t.ProductUnitID,
		UnitName:      t.UnitName,
		UnitFactor:    factor,
		MinQty:        t.MinQty,
		Price:         t.Price,
		CreatedAt:     t.CreatedAt.Unix(),
	}
}

func productPriceToProto(p *model.ProductPrice) *inventoryifacev1.ProductPrice {
	out := &inventoryifacev1.ProductPrice{
		Id:            p.ID,
		ProductId:     p.ProductID,
		UnitPrice:     p.UnitPrice,
		EffectiveFrom: p.EffectiveFrom.Unix(),
		ChangedBy:     p.ChangedBy,
	}
	if p.EffectiveTo != nil {
		out.EffectiveTo = p.EffectiveTo.Unix()
	}
	return out
}
