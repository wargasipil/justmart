package finance

import (
	"context"

	"connectrpc.com/connect"
	"gorm.io/gorm"

	financeifacev1 "github.com/justmart/backend/gen/finance_iface/v1"
	"github.com/justmart/backend/internal/model"
	"github.com/justmart/backend/internal/service/common"
)

// RestoreFinanceCategory puts an archived category back on the pickers.
func (s *FinanceService) RestoreFinanceCategory(
	ctx context.Context,
	req *connect.Request[financeifacev1.RestoreFinanceCategoryRequest],
) (*connect.Response[financeifacev1.RestoreFinanceCategoryResponse], error) {
	var c *model.FinanceCategory
	err := s.db.WithContext(ctx).Transaction(func(tx *gorm.DB) error {
		var err error
		c, err = setCategoryActive(tx, req.Msg.Id, true, func() any { return s.now() })
		return err
	})
	if err != nil {
		return nil, common.AsConnectErr(err)
	}
	return connect.NewResponse(&financeifacev1.RestoreFinanceCategoryResponse{Category: categoryToProto(c)}), nil
}
