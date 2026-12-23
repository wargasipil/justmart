package manufacturer

import (
	"context"
	"errors"
	"strings"

	"connectrpc.com/connect"
	"gorm.io/gorm"

	inventoryifacev1 "github.com/justmart/backend/gen/inventory_iface/v1"
	"github.com/justmart/backend/internal/errs"
	"github.com/justmart/backend/internal/model"
	"github.com/justmart/backend/internal/service/common"
)

// manufacturerFilters is the one predicate behind BOTH ListManufacturers and
// GetManufacturersSummary. Shared rather than copy-pasted: the stat tile above
// the table must describe exactly the set the table pages through, and two
// hand-kept-in-sync WHERE clauses is how that silently stops being true.
// TestGetManufacturersSummary_HonorsListFilters pins it.
func manufacturerFilters(includeInactive bool, query string) func(*gorm.DB) *gorm.DB {
	query = strings.TrimSpace(query)
	return func(q *gorm.DB) *gorm.DB {
		if !includeInactive {
			q = q.Where("active = ?", true)
		}
		if query != "" {
			pattern := "%" + query + "%"
			q = q.Where("name "+common.LikeOp(q)+" ? OR code "+common.LikeOp(q)+" ?", pattern, pattern)
		}
		return q
	}
}

func (s *ManufacturerService) load(ctx context.Context, id string) (*model.Manufacturer, error) {
	if id == "" {
		return nil, errs.Required("manufacturer.id_required", "id")
	}
	var m model.Manufacturer
	err := s.db.WithContext(ctx).Where("id = ?", id).First(&m).Error
	if errors.Is(err, gorm.ErrRecordNotFound) {
		return nil, errs.NotFound("manufacturer.not_found", "manufacturer", id, "")
	}
	if err != nil {
		return nil, connect.NewError(connect.CodeInternal, err)
	}
	return &m, nil
}

func manufacturerToProto(m *model.Manufacturer) *inventoryifacev1.Manufacturer {
	return &inventoryifacev1.Manufacturer{
		Id:           m.ID,
		Code:         m.Code,
		Name:         m.Name,
		Address:      m.Address,
		Phone:        m.Phone,
		ContactEmail: m.ContactEmail,
		Note:         m.Note,
		Active:       m.Active,
		CreatedAt:    m.CreatedAt.Unix(),
	}
}

// assertUnique returns the specific field token for a colliding code or active
// name. `excludeID` skips the row being updated. Engine-agnostic pre-check
// (common.ExistsBy) so the client gets a field error rather than raw DB text;
// the unique indexes backstop the race with the same tokens.
func assertUnique(db *gorm.DB, code, name, excludeID string) error {
	codeWhere, codeArgs := "code = ?", []any{code}
	nameWhere, nameArgs := "name = ? AND active = ?", []any{name, true}
	if excludeID != "" {
		codeWhere += " AND id <> ?"
		codeArgs = append(codeArgs, excludeID)
		nameWhere += " AND id <> ?"
		nameArgs = append(nameArgs, excludeID)
	}
	var other []model.Manufacturer
	if err := db.Select("id", "name").Where(codeWhere, codeArgs...).Limit(1).Find(&other).Error; err != nil {
		return connect.NewError(connect.CodeInternal, err)
	} else if len(other) > 0 {
		return errs.Taken("manufacturer.code_taken", "manufacturer", "code", code, other[0].ID, other[0].Name)
	}
	if err := db.Select("id", "name").Where(nameWhere, nameArgs...).Limit(1).Find(&other).Error; err != nil {
		return connect.NewError(connect.CodeInternal, err)
	} else if len(other) > 0 {
		return errs.Taken("manufacturer.name_taken", "manufacturer", "name", name, other[0].ID, other[0].Name)
	}
	return nil
}

// errRequired names the first empty required field (code, then name).
func errRequired(code, name string) *connect.Error {
	if code == "" {
		return errs.Required("manufacturer.required", "code")
	}
	return errs.Required("manufacturer.required", "name")
}
