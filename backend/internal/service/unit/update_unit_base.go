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

func (u *UnitService) UpdateUnitBase(
	ctx context.Context,
	req *connect.Request[unitifacev1.UpdateUnitBaseRequest],
) (*connect.Response[unitifacev1.UpdateUnitBaseResponse], error) {
	name := strings.TrimSpace(req.Msg.Name)
	if name == "" {
		return nil, errNameRequired()
	}
	var row model.UnitBase
	if err := u.db.WithContext(ctx).First(&row, "id = ?", req.Msg.Id).Error; err != nil {
		if errors.Is(err, gorm.ErrRecordNotFound) {
			return nil, errUnitNotFound(req.Msg.Id)
		}
		return nil, connect.NewError(connect.CodeInternal, err)
	}
	if e := baseNameTaken(u.db.WithContext(ctx), name, row.ID); e != nil {
		return nil, e
	}
	if err := u.db.WithContext(ctx).Model(&row).Update("name", name).Error; err != nil {
		return nil, connect.NewError(connect.CodeInternal, err)
	}
	row.Name = name
	return connect.NewResponse(&unitifacev1.UpdateUnitBaseResponse{
		Base: baseToProto(&row, nil),
	}), nil
}
