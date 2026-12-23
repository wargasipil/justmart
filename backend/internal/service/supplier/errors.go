package supplier

import (
	"strings"

	"connectrpc.com/connect"
	"gorm.io/gorm"

	"github.com/justmart/backend/internal/errs"
	"github.com/justmart/backend/internal/model"
)

// The supplier service's typed errors (docs/errors.md, card E4). Every
// refusal is a shared CommonErr case; the token stays the Connect message
// (what the old screens at /lama map).

// errRequired: code or name left empty (the first empty one is named).
func errRequired(code, name string) *connect.Error {
	if strings.TrimSpace(code) == "" {
		return errs.Required("supplier.required", "code")
	}
	return errs.Required("supplier.required", "name")
}

func errSupplierNotFound(id string) *connect.Error {
	return errs.NotFound("supplier.not_found", "supplier", id, "")
}

// errCodeTaken names the supplier that already has the code (best effort).
func errCodeTaken(db *gorm.DB, code, exceptID string) *connect.Error {
	other := otherSupplier(db, "code = ?", code, exceptID)
	return errs.Taken("supplier.code_taken", "supplier", "code", code, other.ID, other.Name)
}

// errNameTaken names the ACTIVE supplier that already has the name.
func errNameTaken(db *gorm.DB, name, exceptID string) *connect.Error {
	other := otherSupplier(db, "name = ? AND active = ?", name, exceptID, true)
	return errs.Taken("supplier.name_taken", "supplier", "name", name, other.ID, other.Name)
}

// otherSupplier reads the clashing supplier for the sentence; a failed read
// gives an empty row, never a second error.
func otherSupplier(db *gorm.DB, where string, value any, exceptID string, more ...any) model.Supplier {
	var s model.Supplier
	q := db.Select("id", "name").Where(where, append([]any{value}, more...)...)
	if exceptID != "" {
		q = q.Where("id <> ?", exceptID)
	}
	_ = q.Limit(1).Find(&s).Error
	return s
}
