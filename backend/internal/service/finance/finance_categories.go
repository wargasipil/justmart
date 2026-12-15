package finance

import (
	"strings"

	"connectrpc.com/connect"
	"gorm.io/gorm"

	"github.com/justmart/backend/internal/model"
	"github.com/justmart/backend/internal/service/common"
)

// Shared by the finance-category RPCs (one file each).

// checkCategoryName cleans a category name and checks it is free in its list
// (case-insensitive, archived included, so a restore never clashes).
func checkCategoryName(tx *gorm.DB, kind, name, exceptID string) (string, error) {
	name = strings.TrimSpace(name)
	if name == "" {
		return "", common.TokenError(connect.CodeInvalidArgument, "finance.name_required")
	}
	q := tx.Model(&model.FinanceCategory{}).Where("kind = ? AND LOWER(name) = LOWER(?)", kind, name)
	if exceptID != "" {
		q = q.Where("id <> ?", exceptID)
	}
	var n int64
	if err := q.Count(&n).Error; err != nil {
		return "", connect.NewError(connect.CodeInternal, err)
	}
	if n > 0 {
		return "", common.TokenError(connect.CodeAlreadyExists, "finance.category_name_taken")
	}
	return name, nil
}

// setCategoryActive archives or restores a category. Entries keep pointing at
// an archived category (and show its name); it is only no longer offered.
func setCategoryActive(tx *gorm.DB, id string, active bool, now func() any) (*model.FinanceCategory, error) {
	c, err := loadCategory(tx, id)
	if err != nil {
		return nil, err
	}
	if c.Active == active {
		return c, nil
	}
	if err := tx.Model(&model.FinanceCategory{}).Where("id = ?", c.ID).
		Updates(map[string]any{"active": active, "updated_at": now()}).Error; err != nil {
		return nil, connect.NewError(connect.CodeInternal, err)
	}
	return loadCategory(tx, id)
}
