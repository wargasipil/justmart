package stocktake

import (
	"context"
	"strings"

	"connectrpc.com/connect"

	stocktakeifacev1 "github.com/justmart/backend/gen/stocktake_iface/v1"
	"github.com/justmart/backend/internal/auth"
	"github.com/justmart/backend/internal/model"
	"github.com/justmart/backend/internal/service/common"
)

func (s *StocktakeService) StartStocktake(
	ctx context.Context,
	req *connect.Request[stocktakeifacev1.StartStocktakeRequest],
) (*connect.Response[stocktakeifacev1.StartStocktakeResponse], error) {
	caller, err := auth.MustPrincipal(ctx)
	if err != nil {
		return nil, err
	}
	warehouseID, err := common.ResolveWarehouse(ctx, s.db, caller)
	if err != nil {
		return nil, err
	}
	// One DRAFT per warehouse — reject only if a draft is already open in THIS
	// warehouse (counting two warehouses concurrently is allowed).
	var existing []model.StocktakeSession
	if err := s.db.WithContext(ctx).
		Where("status = ? AND warehouse_id = ?", stocktakeStatusDraft, warehouseID).
		Order("created_at ASC, id ASC").Limit(1).Find(&existing).Error; err != nil {
		return nil, connect.NewError(connect.CodeInternal, err)
	}
	if len(existing) > 0 {
		// The start dialog recognises this token to offer the running opname;
		// the detail names it (and its warehouse).
		return nil, errDraftOpen(s.db.WithContext(ctx), &existing[0], warehouseID)
	}

	session := model.StocktakeSession{
		Name:        strings.TrimSpace(req.Msg.Name),
		Status:      stocktakeStatusDraft,
		CreatedBy:   caller.UserID,
		WarehouseID: &warehouseID,
	}
	if err := s.db.WithContext(ctx).Create(&session).Error; err != nil {
		return nil, connect.NewError(connect.CodeInternal, err)
	}
	out, err := s.hydrateSession(ctx, &session)
	if err != nil {
		return nil, err
	}
	return connect.NewResponse(&stocktakeifacev1.StartStocktakeResponse{Session: out}), nil
}
