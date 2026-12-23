package category

import (
	"context"
	"errors"
	"strings"
	"unicode/utf8"

	errorifacev1 "github.com/justmart/backend/gen/error_iface/v1"

	"connectrpc.com/connect"
	"gorm.io/gorm"

	inventoryifacev1 "github.com/justmart/backend/gen/inventory_iface/v1"
	"github.com/justmart/backend/internal/errs"
	"github.com/justmart/backend/internal/model"
	"github.com/justmart/backend/internal/service/common"
)

// Field caps. The list shows the name in a tree cell and the note as one
// line under it; anything longer is a paragraph, not a category.
const (
	MaxNameLen = 80
	MaxNoteLen = 200
)

// categoryFilters is the one predicate behind ListCategories (and any future
// summary): kept in one place so a count can never describe a different set.
func categoryFilters(includeInactive, onlyArchived bool, query string) func(*gorm.DB) *gorm.DB {
	query = strings.TrimSpace(query)
	return func(q *gorm.DB) *gorm.DB {
		if onlyArchived {
			q = q.Where("active = ?", false)
		} else if !includeInactive {
			q = q.Where("active = ?", true)
		}
		if query != "" {
			q = q.Where("name "+common.LikeOp(q)+" ?", "%"+query+"%")
		}
		return q
	}
}

func (s *CategoryService) load(ctx context.Context, id string) (*model.Category, error) {
	return loadCategory(s.db.WithContext(ctx), id)
}

func loadCategory(db *gorm.DB, id string) (*model.Category, error) {
	if strings.TrimSpace(id) == "" {
		return nil, errs.Required("category.id_required", "id")
	}
	var c model.Category
	err := db.Where("id = ?", id).First(&c).Error
	if errors.Is(err, gorm.ErrRecordNotFound) {
		return nil, errs.NotFound("category.not_found", "category", id, "")
	}
	if err != nil {
		return nil, connect.NewError(connect.CodeInternal, err)
	}
	return &c, nil
}

func deref(p *string) string {
	if p == nil {
		return ""
	}
	return *p
}

// ref turns the wire's string into the column's nullable form: "" = NULL.
func ref(id string) *string {
	id = strings.TrimSpace(id)
	if id == "" {
		return nil
	}
	return &id
}

// form is the validated, trimmed shape of a create/update request.
type form struct {
	name             string
	parentID         string
	note             string
	prescriptionOnly bool
}

// checkFoodCostTarget: basis points of the selling price, 0..10000 (card R2).
func checkFoodCostTarget(bp int32) error {
	if bp < 0 || bp > 10000 {
		// The form asks a percentage; the request carries basis points.
		return errs.Invalid("category.food_cost_target_invalid", &errorifacev1.InvalidFieldErr{
			Field: "food_cost_target", Rule: "range", Min: 0, Max: 100,
		})
	}
	return nil
}

func readForm(name, parentID, note string, rx bool) (form, error) {
	f := form{
		name:             strings.TrimSpace(name),
		parentID:         strings.TrimSpace(parentID),
		note:             strings.TrimSpace(note),
		prescriptionOnly: rx,
	}
	if f.name == "" {
		return f, errs.Required("category.required", "name")
	}
	if utf8.RuneCountInString(f.name) > MaxNameLen {
		return f, errs.Invalid("category.name_too_long", &errorifacev1.InvalidFieldErr{Field: "name", Rule: "max_len", Max: MaxNameLen})
	}
	if utf8.RuneCountInString(f.note) > MaxNoteLen {
		return f, errs.Invalid("category.note_too_long", &errorifacev1.InvalidFieldErr{Field: "note", Rule: "max_len", Max: MaxNoteLen})
	}
	return f, nil
}

// countActiveSubs counts the ACTIVE sub-categories under id.
func countActiveSubs(db *gorm.DB, id string) (int64, error) {
	var n int64
	err := db.Model(&model.Category{}).Where("parent_id = ? AND active = ?", id, true).Count(&n).Error
	return n, err
}

// assertParent checks the two-level shape for a category that is to sit under
// parentID ("" = it is a group, always fine). selfID is the category being
// edited ("" on create). The parent must exist, be active, be a GROUP itself,
// and not be the category; a category that already holds sub-categories cannot
// become a sub-category (that would make three levels).
func assertParent(db *gorm.DB, parentID, selfID string) error {
	if parentID == "" {
		return nil
	}
	if parentID == selfID {
		return errParentInvalid(parentID)
	}
	var parent model.Category
	err := db.Where("id = ?", parentID).First(&parent).Error
	if errors.Is(err, gorm.ErrRecordNotFound) {
		return errParentInvalid(parentID)
	}
	if err != nil {
		return connect.NewError(connect.CodeInternal, err)
	}
	if !parent.Active {
		return errs.Archived("category.parent_archived", "category", parent.ID, parent.Name)
	}
	if parent.ParentID != nil {
		return errParentNotGroup(&parent)
	}
	if selfID != "" {
		subs, err := countActiveSubs(db, selfID)
		if err != nil {
			return connect.NewError(connect.CodeInternal, err)
		}
		if subs > 0 {
			return errGroupHasSubcategories(db, selfID, subs)
		}
	}
	return nil
}

// assertUniqueName: a name is unique, case-insensitively, among the ACTIVE
// siblings under one parent. Engine-agnostic pre-check so the client gets a
// field token; the partial unique index backstops the race.
func assertUniqueName(db *gorm.DB, name, parentID, excludeID string) error {
	where := "LOWER(name) = LOWER(?) AND active = ?"
	args := []any{name, true}
	if parentID == "" {
		where += " AND parent_id IS NULL"
	} else {
		where += " AND parent_id = ?"
		args = append(args, parentID)
	}
	if excludeID != "" {
		where += " AND id <> ?"
		args = append(args, excludeID)
	}
	var other []model.Category
	if err := db.Select("id", "name").Where(where, args...).Limit(1).Find(&other).Error; err != nil {
		return connect.NewError(connect.CodeInternal, err)
	}
	if len(other) > 0 {
		return errs.Taken("category.name_taken", "category", "name", name, other[0].ID, other[0].Name)
	}
	return nil
}

func categoryToProto(c *model.Category) *inventoryifacev1.Category {
	return &inventoryifacev1.Category{
		Id:               c.ID,
		Name:             c.Name,
		ParentId:         deref(c.ParentID),
		Note:             c.Note,
		PrescriptionOnly: c.PrescriptionOnly,
		FoodCostTargetBp: c.FoodCostTargetBP,
		Active:           c.Active,
		CreatedAt:        c.CreatedAt.Unix(),
		CreatedBy:        deref(c.CreatedBy),
	}
}

// toProtos converts a page of rows and batch-loads the per-row figures (active
// product count, active sub-category count, creator name) in three queries,
// never one per row.
func (s *CategoryService) toProtos(ctx context.Context, rows []model.Category) ([]*inventoryifacev1.Category, error) {
	out := make([]*inventoryifacev1.Category, 0, len(rows))
	if len(rows) == 0 {
		return out, nil
	}
	ids := make([]string, 0, len(rows))
	userIDs := make([]string, 0, len(rows))
	for i := range rows {
		ids = append(ids, rows[i].ID)
		if rows[i].CreatedBy != nil {
			userIDs = append(userIDs, *rows[i].CreatedBy)
		}
	}
	db := s.db.WithContext(ctx)

	type countRow struct {
		ID string `gorm:"column:id"`
		N  int64  `gorm:"column:n"`
	}
	var products []countRow
	if err := db.Model(&model.Product{}).
		Select("category_id AS id, COUNT(*) AS n").
		Where("active = ? AND category_id IN ?", true, ids).
		Group("category_id").Scan(&products).Error; err != nil {
		return nil, connect.NewError(connect.CodeInternal, err)
	}
	var subs []countRow
	if err := db.Model(&model.Category{}).
		Select("parent_id AS id, COUNT(*) AS n").
		Where("active = ? AND parent_id IN ?", true, ids).
		Group("parent_id").Scan(&subs).Error; err != nil {
		return nil, connect.NewError(connect.CodeInternal, err)
	}
	names := map[string]string{}
	if userIDs = common.DedupeIDs(userIDs); len(userIDs) > 0 {
		var users []struct {
			ID   string `gorm:"column:id"`
			Name string `gorm:"column:name"`
		}
		if err := db.Model(&model.User{}).Select("id, name").
			Where("id IN ?", userIDs).Scan(&users).Error; err != nil {
			return nil, connect.NewError(connect.CodeInternal, err)
		}
		for _, u := range users {
			names[u.ID] = u.Name
		}
	}
	productN := map[string]int64{}
	for _, r := range products {
		productN[r.ID] = r.N
	}
	subN := map[string]int64{}
	for _, r := range subs {
		subN[r.ID] = r.N
	}
	for i := range rows {
		p := categoryToProto(&rows[i])
		p.ProductCount = int32(productN[rows[i].ID])
		p.SubcategoryCount = int32(subN[rows[i].ID])
		p.CreatedByName = names[p.CreatedBy]
		out = append(out, p)
	}
	return out, nil
}

func (s *CategoryService) toProto(ctx context.Context, c *model.Category) (*inventoryifacev1.Category, error) {
	out, err := s.toProtos(ctx, []model.Category{*c})
	if err != nil {
		return nil, err
	}
	return out[0], nil
}
