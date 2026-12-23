package unit

import (
	"connectrpc.com/connect"
	"gorm.io/gorm"

	"github.com/justmart/backend/internal/errs"
	"github.com/justmart/backend/internal/model"
)

// The unit catalog's typed errors (docs/errors.md, card E3): only shared
// CommonErr cases.

func errNameRequired() *connect.Error { return errs.Required("unit.name_required", "name") }

func errFactorInvalid() *connect.Error { return errs.Min("unit.factor_invalid", "factor", 2) }

func errUnitNotFound(id string) *connect.Error {
	return errs.NotFound("unit.not_found", "unit", id, "")
}

// baseNameTaken pre-checks the unique base-unit name (exact, any state, like
// the index): the taken error names the unit that has it.
func baseNameTaken(db *gorm.DB, name, excludeID string) *connect.Error {
	q := db.Select("id", "name").Where("name = ?", name)
	if excludeID != "" {
		q = q.Where("id <> ?", excludeID)
	}
	var other []model.UnitBase
	if q.Limit(1).Find(&other).Error == nil && len(other) > 0 {
		return errs.Taken("unit.name_taken", "unit", "name", name, other[0].ID, other[0].Name)
	}
	return nil
}

// derivativeNameTaken: a name is unique among the base's ACTIVE derivatives.
func derivativeNameTaken(db *gorm.DB, baseID, name, excludeID string) *connect.Error {
	q := db.Select("id", "name").Where("base_unit_id = ? AND name = ? AND active", baseID, name)
	if excludeID != "" {
		q = q.Where("id <> ?", excludeID)
	}
	var other []model.UnitDerivative
	if q.Limit(1).Find(&other).Error == nil && len(other) > 0 {
		return errs.Taken("unit.name_taken", "unit", "name", name, other[0].ID, other[0].Name)
	}
	return nil
}
