package product

import (
	"context"
	"strings"

	"connectrpc.com/connect"
	"gorm.io/gorm/clause"

	inventoryifacev1 "github.com/justmart/backend/gen/inventory_iface/v1"
	"github.com/justmart/backend/internal/auth"
	"github.com/justmart/backend/internal/model"
	"github.com/justmart/backend/internal/service/common"
)

func (s *ProductService) ListProducts(
	ctx context.Context,
	req *connect.Request[inventoryifacev1.ListProductsRequest],
) (*connect.Response[inventoryifacev1.ListProductsResponse], error) {
	caller, err := auth.MustPrincipal(ctx)
	if err != nil {
		return nil, err
	}
	limit, offset := common.NormPage(req.Msg.Limit, req.Msg.Offset)
	filters, err := parseProductFilters(ctx, s.db, caller,
		req.Msg.IncludeInactive, req.Msg.OnlyArchived, req.Msg.Query, req.Msg.OpnameBefore, req.Msg.CategoryId, req.Msg.Kind)
	if err != nil {
		return nil, err
	}

	var total int64
	if err := filters.apply(s.db.WithContext(ctx).Model(&model.Product{})).Count(&total).Error; err != nil {
		return nil, connect.NewError(connect.CodeInternal, err)
	}
	// A product whose SKU IS the query comes first, then by name (id breaks a
	// tie, so paging never shuffles two products of one name). The till's scan
	// fallback relies on it: a shop with more products than the till loads asks
	// here for a scanned SKU, and other SKUs or names that merely contain it
	// must not crowd the exact one off the page.
	order := clause.OrderBy{Expression: clause.Expr{SQL: "name, id"}}
	if q := strings.TrimSpace(req.Msg.Query); q != "" {
		order = clause.OrderBy{Expression: clause.Expr{
			SQL:                "CASE WHEN LOWER(sku) = LOWER(?) THEN 0 ELSE 1 END, name, id",
			Vars:               []any{q},
			WithoutParentheses: true,
		}}
	}
	var rows []model.Product
	if err := filters.apply(s.db.WithContext(ctx).Model(&model.Product{})).
		Clauses(order).Offset(offset).Limit(limit).Find(&rows).Error; err != nil {
		return nil, connect.NewError(connect.CodeInternal, err)
	}
	out := make([]*inventoryifacev1.Product, 0, len(rows))
	for i := range rows {
		out = append(out, productToProto(&rows[i]))
	}
	if err := s.enrichStock(ctx, caller, out); err != nil {
		return nil, err
	}
	if err := s.enrichLastStocktake(ctx, caller, out); err != nil {
		return nil, err
	}
	if err := s.enrichLastRestock(ctx, caller, out); err != nil {
		return nil, err
	}
	if err := s.attachUnits(ctx, out); err != nil {
		return nil, err
	}
	redactCost(caller, out)
	return connect.NewResponse(&inventoryifacev1.ListProductsResponse{
		Products: out,
		Total:    int32(total),
	}), nil
}
