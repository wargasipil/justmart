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

func (u *UnitService) CreateUnitDerivative(
	ctx context.Context,
	req *connect.Request[unitifacev1.CreateUnitDerivativeRequest],
) (*connect.Response[unitifacev1.CreateUnitDerivativeResponse], error) {
	name := strings.TrimSpace(req.Msg.Name)
	if name == "" {
		return nil, errNameRequired()
	}
	if req.Msg.Factor <= 1 {
		return nil, errFactorInvalid()
	}
	// Confirm the base exists.
	var base model.UnitBase
	if err := u.db.WithContext(ctx).First(&base, "id = ?", req.Msg.BaseUnitId).Error; err != nil {
		if errors.Is(err, gorm.ErrRecordNotFound) {
			return nil, errUnitNotFound(req.Msg.BaseUnitId)
		}
		return nil, connect.NewError(connect.CodeInternal, err)
	}
	row := model.UnitDerivative{
		BaseUnitID: req.Msg.BaseUnitId,
		Name:       name,
		Factor:     req.Msg.Factor,
		SortOrder:  req.Msg.SortOrder,
		Active:     true,
	}
	if e := derivativeNameTaken(u.db.WithContext(ctx), req.Msg.BaseUnitId, name, ""); e != nil {
		return nil, e
	}
	if err := u.db.WithContext(ctx).Create(&row).Error; err != nil {
		return nil, connect.NewError(connect.CodeInternal, err)
	}
	return connect.NewResponse(&unitifacev1.CreateUnitDerivativeResponse{
		Derivative: derivativeToProto(&row),
	}), nil
}
