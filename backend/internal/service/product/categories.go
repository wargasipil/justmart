package product

import (
	"errors"
	"strings"

	"connectrpc.com/connect"
	"gorm.io/gorm"

	"github.com/justmart/backend/internal/model"
	"github.com/justmart/backend/internal/service/common"
)

// categoryRef turns the wire's string into the column's nullable form: "" =
// NULL (not categorized), never an empty string that would break the FK.
func categoryRef(id string) *string {
	id = strings.TrimSpace(id)
	if id == "" {
		return nil
	}
	return &id
}

// assertCategoryAssignable: a product may only be PUT in an existing, ACTIVE
// category. Checked only when the category changes, so a product already in a
// category that was archived later stays editable in every other field (the
// rule assertAssignable follows for a manufacturer).
func assertCategoryAssignable(tx *gorm.DB, id string) error {
	var c model.Category
	err := tx.Where("id = ?", id).First(&c).Error
	if errors.Is(err, gorm.ErrRecordNotFound) {
		return common.TokenError(connect.CodeNotFound, "category.not_found")
	}
	if err != nil {
		return connect.NewError(connect.CodeInternal, err)
	}
	if !c.Active {
		return common.TokenError(connect.CodeFailedPrecondition, "category.archived")
	}
	return nil
}
