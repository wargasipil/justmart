package batch

import (
	"context"
	"errors"

	errorifacev1 "github.com/justmart/backend/gen/error_iface/v1"

	"connectrpc.com/connect"
	"gorm.io/gorm"

	inventoryifacev1 "github.com/justmart/backend/gen/inventory_iface/v1"
	"github.com/justmart/backend/internal/errs"
	"github.com/justmart/backend/internal/model"
	"github.com/justmart/backend/internal/service/common"
)

// newLotCost is what a hand-entered lot (CreateBatch, Tambah batch) costs:
// the per-base cost every reader uses, and, when the shop typed the price of a
// pack ("Rp 65.000 per box"), that exact pack price and its size.
type newLotCost struct {
	perBase    int64
	packPrice  int64 // 0 = no exact pack figure
	packFactor int64
}

// lotCost reads the request's cost the way a purchase-order line is read
// (card CF2). No unit: cost_price is per base, as before. A unit of more than
// one base unit with a pack price: that price is kept exactly on the lot
// (cost_pack_price / cost_pack_factor) and cost_price is its half-up per-base
// derivative through common.NetUnitCost, the same derivation CreateReceipt
// uses, so a box of 30 at Rp 65.000 reads 65.000 and never 30 x 2.167. The
// unit must be an active unit of the product and initial_quantity (base) whole
// units of it.
func (s *BatchService) lotCost(ctx context.Context, msg *inventoryifacev1.CreateBatchRequest) (newLotCost, error) {
	out := newLotCost{perBase: msg.CostPrice}
	if msg.ProductUnitId == "" {
		return out, nil
	}
	var u model.ProductUnit
	err := s.db.WithContext(ctx).
		Where("id = ? AND product_id = ? AND active", msg.ProductUnitId, msg.ProductId).
		First(&u).Error
	if errors.Is(err, gorm.ErrRecordNotFound) {
		return out, errs.Common(connect.CodeInvalidArgument, "batch.unit_not_found", &errorifacev1.CommonErr{
			Error: &errorifacev1.CommonErr_NotFound{NotFound: &errorifacev1.NotFoundErr{Entity: "unit", Id: msg.ProductUnitId}},
		})
	}
	if err != nil {
		return out, connect.NewError(connect.CodeInternal, err)
	}
	factor := u.Factor
	if factor < 1 {
		factor = 1
	}
	if msg.InitialQuantity%factor != 0 {
		return out, errQtyNotWholeUnits(s.db.WithContext(ctx), &u, msg.InitialQuantity)
	}
	if msg.PackCostPrice <= 0 {
		return out, nil
	}
	if factor == 1 {
		out.perBase = msg.PackCostPrice
		return out, nil
	}
	out.perBase = common.NetUnitCost(msg.PackCostPrice, factor, 0, 0)
	out.packPrice = msg.PackCostPrice
	out.packFactor = factor
	return out, nil
}
