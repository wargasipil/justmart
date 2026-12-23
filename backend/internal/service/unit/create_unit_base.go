package unit

import (
	"context"
	"strings"

	"connectrpc.com/connect"

	unitifacev1 "github.com/justmart/backend/gen/unit_iface/v1"
	"github.com/justmart/backend/internal/model"
)

func (u *UnitService) CreateUnitBase(
	ctx context.Context,
	req *connect.Request[unitifacev1.CreateUnitBaseRequest],
) (*connect.Response[unitifacev1.CreateUnitBaseResponse], error) {
	name := strings.TrimSpace(req.Msg.Name)
	if name == "" {
		return nil, errNameRequired()
	}
	if e := baseNameTaken(u.db.WithContext(ctx), name, ""); e != nil {
		return nil, e
	}
	row := model.UnitBase{Name: name, Active: true}
	if err := u.db.WithContext(ctx).Create(&row).Error; err != nil {
		return nil, connect.NewError(connect.CodeInternal, err)
	}
	return connect.NewResponse(&unitifacev1.CreateUnitBaseResponse{
		Base: baseToProto(&row, nil),
	}), nil
}
