package finance

import (
	"context"

	"connectrpc.com/connect"
	"gorm.io/gorm"

	financeifacev1 "github.com/justmart/backend/gen/finance_iface/v1"
	"github.com/justmart/backend/internal/model"
	"github.com/justmart/backend/internal/service/common"
)

// UpdateFinanceCategory renames a category. Its list (kind) is fixed; entries
// already booked show the new name.
func (s *FinanceService) UpdateFinanceCategory(
	ctx context.Context,
	req *connect.Request[financeifacev1.UpdateFinanceCategoryRequest],
) (*connect.Response[financeifacev1.UpdateFinanceCategoryResponse], error) {
	var c *model.FinanceCategory
	err := s.db.WithContext(ctx).Transaction(func(tx *gorm.DB) error {
		cur, err := loadCategory(tx, req.Msg.Id)
		if err != nil {
			return err
		}
		name, err := checkCategoryName(tx, cur.Kind, req.Msg.Name, cur.ID)
		if err != nil {
			return err
		}
		if err := tx.Model(&model.FinanceCategory{}).Where("id = ?", cur.ID).
			Updates(map[string]any{"name": name, "updated_at": s.now()}).Error; err != nil {
			return connect.NewError(connect.CodeInternal, err)
		}
		c, err = loadCategory(tx, cur.ID)
		return err
	})
	if err != nil {
		return nil, common.AsConnectErr(err)
	}
	return connect.NewResponse(&financeifacev1.UpdateFinanceCategoryResponse{Category: categoryToProto(c)}), nil
}
