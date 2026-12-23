package warehouse

import (
	"context"
	"strings"

	"connectrpc.com/connect"
	"gorm.io/gorm"

	warehouseifacev1 "github.com/justmart/backend/gen/warehouse_iface/v1"
	"github.com/justmart/backend/internal/auth"
	"github.com/justmart/backend/internal/errs"
	"github.com/justmart/backend/internal/model"
	"github.com/justmart/backend/internal/service/common"
	"github.com/justmart/backend/internal/service/finance"
)

func (s *WarehouseService) CreateWarehouse(
	ctx context.Context,
	req *connect.Request[warehouseifacev1.CreateWarehouseRequest],
) (*connect.Response[warehouseifacev1.CreateWarehouseResponse], error) {
	caller, err := auth.MustPrincipal(ctx)
	if err != nil {
		return nil, err
	}
	code := strings.TrimSpace(strings.ToUpper(req.Msg.Code))
	name := strings.TrimSpace(req.Msg.Name)
	if code == "" {
		return nil, errs.Required("warehouse.required", "code")
	}
	if name == "" {
		return nil, errs.Required("warehouse.required", "name")
	}
	row := model.Warehouse{
		Code:    code,
		Name:    name,
		Address: strings.TrimSpace(req.Msg.Address),
		Phone:   strings.TrimSpace(req.Msg.Phone),
		Active:  true,
	}
	err = s.db.WithContext(ctx).Transaction(func(tx *gorm.DB) error {
		// Pre-check uniqueness so a dup code is a specific AlreadyExists token
		// (was previously a misleading Internal wrapping raw constraint text).
		if taken, e := common.ExistsBy(tx, &model.Warehouse{}, "code = ?", code); e != nil {
			return connect.NewError(connect.CodeInternal, e)
		} else if taken {
			return errCodeTaken(tx, code)
		}
		if err := tx.Create(&row).Error; err != nil {
			// The unique index backstops a race with the pre-check above.
			return errs.Taken("warehouse.code_taken", "warehouse", "code", code, "", "")
		}
		// Auto-grant the creator access so they can use it immediately.
		if err := tx.Save(&model.UserWarehouse{
			UserID:      caller.UserID,
			WarehouseID: row.ID,
		}).Error; err != nil {
			return err
		}
		// Its own "Kas <name>" for cash sales, once (v2.0.1, as at boot).
		_, err := finance.EnsureDefaultCashAccount(ctx, tx, row.ID, caller.UserID)
		return err
	})
	if err != nil {
		return nil, common.AsConnectErr(err)
	}
	return connect.NewResponse(&warehouseifacev1.CreateWarehouseResponse{Warehouse: warehouseToProto(&row)}), nil
}
