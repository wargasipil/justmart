package shift

import (
	"context"

	"connectrpc.com/connect"
	"gorm.io/gorm"

	posifacev1 "github.com/justmart/backend/gen/pos_iface/v1"
	"github.com/justmart/backend/internal/model"
	"github.com/justmart/backend/internal/service/common"
)

// ListDrawers lists the drawers of the caller's active warehouse, each with
// its open shift. A warehouse with no drawer gets its "Laci 1" first.
func (s *ShiftService) ListDrawers(
	ctx context.Context,
	req *connect.Request[posifacev1.ListDrawersRequest],
) (*connect.Response[posifacev1.ListDrawersResponse], error) {
	_, wh, err := s.callerWarehouse(ctx)
	if err != nil {
		return nil, err
	}
	limit, offset := common.NormPage(req.Msg.Limit, req.Msg.Offset)
	out := &posifacev1.ListDrawersResponse{}
	err = s.db.WithContext(ctx).Transaction(func(tx *gorm.DB) error {
		if err := ensureDefaultDrawer(tx, wh); err != nil {
			return connect.NewError(connect.CodeInternal, err)
		}
		filter := func(q *gorm.DB) *gorm.DB {
			q = q.Where("warehouse_id = ?", wh)
			if !req.Msg.IncludeInactive {
				q = q.Where("active")
			}
			return q
		}
		var total int64
		if err := filter(tx.Model(&model.CashDrawer{})).Count(&total).Error; err != nil {
			return connect.NewError(connect.CodeInternal, err)
		}
		var ds []model.CashDrawer
		if err := filter(tx).Order("lower(name), id").Offset(offset).Limit(limit).Find(&ds).Error; err != nil {
			return connect.NewError(connect.CodeInternal, err)
		}
		drawers, err := drawersToProto(tx, ds)
		if err != nil {
			return err
		}
		out.Drawers, out.Total = drawers, int32(total)
		return nil
	})
	if err != nil {
		return nil, common.AsConnectErr(err)
	}
	return connect.NewResponse(out), nil
}
