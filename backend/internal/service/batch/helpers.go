package batch

import (
	"context"
	"errors"
	"time"

	errorifacev1 "github.com/justmart/backend/gen/error_iface/v1"

	"connectrpc.com/connect"
	"gorm.io/gorm"

	inventoryifacev1 "github.com/justmart/backend/gen/inventory_iface/v1"
	"github.com/justmart/backend/internal/errs"
	"github.com/justmart/backend/internal/model"
	"github.com/justmart/backend/internal/service/common"
)

func (s *BatchService) load(ctx context.Context, id string) (*model.Batch, error) {
	if id == "" {
		return nil, errs.Required("batch.id_required", "id")
	}
	var batch model.Batch
	err := s.db.WithContext(ctx).Where("id = ?", id).First(&batch).Error
	if errors.Is(err, gorm.ErrRecordNotFound) {
		return nil, errBatchNotFound(id)
	}
	if err != nil {
		return nil, connect.NewError(connect.CodeInternal, err)
	}
	return &batch, nil
}

// attachUnits batch-loads each batch's owning-product active units (base first,
// then by factor) and sets them on the protos. No N+1 — one query for the page.
// Lets a picker offer per-line unit entry (e.g. transfer "2 box"); stock stays
// in base units. Mirrors product.attachUnits, scoped to the batches' products.
func (s *BatchService) attachUnits(ctx context.Context, batches []*inventoryifacev1.Batch) error {
	if len(batches) == 0 {
		return nil
	}
	idSet := make(map[string]struct{}, len(batches))
	for _, b := range batches {
		if b.ProductId != "" {
			idSet[b.ProductId] = struct{}{}
		}
	}
	ids := make([]string, 0, len(idSet))
	for id := range idSet {
		ids = append(ids, id)
	}
	var rows []model.ProductUnit
	if err := s.db.WithContext(ctx).
		Where("product_id IN ? AND active", ids).
		Order("is_base DESC, factor ASC").
		Find(&rows).Error; err != nil {
		return connect.NewError(connect.CodeInternal, err)
	}
	byProduct := make(map[string][]*inventoryifacev1.ProductUnit, len(ids))
	for i := range rows {
		byProduct[rows[i].ProductID] = append(byProduct[rows[i].ProductID], productUnitToProto(&rows[i]))
	}
	for _, b := range batches {
		b.Units = byProduct[b.ProductId]
	}
	return nil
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

// assertMayHaveNoExpiry refuses a "does not expire" lot for a product that must
// carry a real date (common.NoExpiryAllowed: a prescription medicine in
// pharmacy mode). Shared by CreateBatch and SetBatchExpiry.
func (s *BatchService) assertMayHaveNoExpiry(ctx context.Context, db *gorm.DB, productID string) error {
	ok, err := common.NoExpiryAllowed(ctx, db, productID)
	if errors.Is(err, gorm.ErrRecordNotFound) {
		return errs.Common(connect.CodeInvalidArgument, "batch.product_required", &errorifacev1.CommonErr{
			Error: &errorifacev1.CommonErr_NotFound{NotFound: &errorifacev1.NotFoundErr{Entity: "product", Id: productID}},
		})
	}
	if err != nil {
		return connect.NewError(connect.CodeInternal, err)
	}
	if !ok {
		return errExpiryRequired(db, productID)
	}
	return nil
}

// assertNotExpired refuses a NEW lot whose expiry is already before today in
// a pharmacy: the same rule Terima barang follows (purchasing.expiry_past), so
// Tambah batch is no back door for expired medicine onto the shelf. A shop
// only gets the dialog's warning, as on Terima barang. Today is the shop's
// local day (common.ExpiryPassed).
func (s *BatchService) assertNotExpired(ctx context.Context, db *gorm.DB, productID string, expiry time.Time) error {
	if !common.ExpiryPassed(expiry, time.Now()) {
		return nil
	}
	pharmacy, err := common.IsPharmacyMode(ctx, db)
	if err != nil {
		return connect.NewError(connect.CodeInternal, err)
	}
	if !pharmacy {
		return nil
	}
	return errExpiryPast(db, productID, expiry)
}

func batchToProto(b *model.Batch, qty int64) *inventoryifacev1.Batch {
	out := &inventoryifacev1.Batch{
		Id:              b.ID,
		ProductId:       b.ProductID,
		BatchNumber:     b.BatchNumber,
		ExpiryDate:      b.ExpiryDate.Format(common.DateLayout),
		CostPrice:       b.CostPrice,
		CostPackPrice:   b.CostPackPrice,
		CostPackFactor:  b.CostPackFactor,
		ReceivedAt:      b.ReceivedAt.Format(common.DateLayout),
		CurrentQuantity: qty,
		CreatedAt:       b.CreatedAt.Unix(),
		ExpirySource:    inventoryifacev1.ExpirySource(common.ExpirySourceToWire(b.ExpirySource)),
	}
	if b.SupplierID != nil {
		out.SupplierId = *b.SupplierID
	}
	// Who MADE the lot, as opposed to who sold it. Empty on everything that
	// predates the column and on the manual CreateBatch path.
	if b.ManufacturerID != nil {
		out.ManufacturerId = *b.ManufacturerID
	}
	return out
}
