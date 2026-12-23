package finance

import (
	"context"

	"connectrpc.com/connect"
	"gorm.io/gorm"

	financeifacev1 "github.com/justmart/backend/gen/finance_iface/v1"
	"github.com/justmart/backend/internal/errs"
	"github.com/justmart/backend/internal/model"
	"github.com/justmart/backend/internal/service/common"
)

// CreateFinanceCategory adds a category to the income or expense list.
func (s *FinanceService) CreateFinanceCategory(
	ctx context.Context,
	req *connect.Request[financeifacev1.CreateFinanceCategoryRequest],
) (*connect.Response[financeifacev1.CreateFinanceCategoryResponse], error) {
	kind := categoryKindToString(req.Msg.Kind)
	if kind == "" {
		return nil, errs.Required("finance.category_kind_required", "kind")
	}
	var c model.FinanceCategory
	err := s.db.WithContext(ctx).Transaction(func(tx *gorm.DB) error {
		name, err := checkCategoryName(tx, kind, req.Msg.Name, "")
		if err != nil {
			return err
		}
		now := s.now()
		c = model.FinanceCategory{Kind: kind, Name: name, Active: true, CreatedAt: now, UpdatedAt: now}
		if err := tx.Create(&c).Error; err != nil {
			if _, e := checkCategoryName(tx, kind, name, ""); e != nil {
				return e
			}
			return connect.NewError(connect.CodeInternal, err)
		}
		return nil
	})
	if err != nil {
		return nil, common.AsConnectErr(err)
	}
	return connect.NewResponse(&financeifacev1.CreateFinanceCategoryResponse{Category: categoryToProto(&c)}), nil
}
