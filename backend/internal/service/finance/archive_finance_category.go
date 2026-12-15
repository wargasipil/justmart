package finance

import (
	"context"

	"connectrpc.com/connect"
	"gorm.io/gorm"

	financeifacev1 "github.com/justmart/backend/gen/finance_iface/v1"
	"github.com/justmart/backend/internal/model"
	"github.com/justmart/backend/internal/service/common"
)

// ArchiveFinanceCategory takes a category off the pickers. Entries that use it keep it
// (and its name); nothing is deleted.
func (s *FinanceService) ArchiveFinanceCategory(
	ctx context.Context,
	req *connect.Request[financeifacev1.ArchiveFinanceCategoryRequest],
) (*connect.Response[financeifacev1.ArchiveFinanceCategoryResponse], error) {
	var c *model.FinanceCategory
	err := s.db.WithContext(ctx).Transaction(func(tx *gorm.DB) error {
		var err error
		c, err = setCategoryActive(tx, req.Msg.Id, false, func() any { return s.now() })
		return err
	})
	if err != nil {
		return nil, common.AsConnectErr(err)
	}
	return connect.NewResponse(&financeifacev1.ArchiveFinanceCategoryResponse{Category: categoryToProto(c)}), nil
}
