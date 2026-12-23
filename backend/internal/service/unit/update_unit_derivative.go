package unit

import (
	"context"
	"errors"
	"strings"

	"connectrpc.com/connect"
	"gorm.io/gorm"

	unitifacev1 "github.com/justmart/backend/gen/unit_iface/v1"
	"github.com/justmart/backend/internal/model"
)

func (u *UnitService) UpdateUnitDerivative(
	ctx context.Context,
	req *connect.Request[unitifacev1.UpdateUnitDerivativeRequest],
) (*connect.Response[unitifacev1.UpdateUnitDerivativeResponse], error) {
	name := strings.TrimSpace(req.Msg.Name)
	if name == "" {
		return nil, errNameRequired()
	}
	if req.Msg.Factor <= 1 {
		return nil, errFactorInvalid()
	}
	var row model.UnitDerivative
	if err := u.db.WithContext(ctx).First(&row, "id = ?", req.Msg.Id).Error; err != nil {
		if errors.Is(err, gorm.ErrRecordNotFound) {
			return nil, errUnitNotFound(req.Msg.Id)
		}
		return nil, connect.NewError(connect.CodeInternal, err)
	}
	if row.Active {
		if e := derivativeNameTaken(u.db.WithContext(ctx), row.BaseUnitID, name, row.ID); e != nil {
			return nil, e
		}
	}
	if err := u.db.WithContext(ctx).Model(&row).Updates(map[string]any{
		"name":       name,
		"factor":     req.Msg.Factor,
		"sort_order": req.Msg.SortOrder,
	}).Error; err != nil {
		return nil, connect.NewError(connect.CodeInternal, err)
	}
	row.Name = name
	row.Factor = req.Msg.Factor
	row.SortOrder = req.Msg.SortOrder
	return connect.NewResponse(&unitifacev1.UpdateUnitDerivativeResponse{
		Derivative: derivativeToProto(&row),
	}), nil
}
