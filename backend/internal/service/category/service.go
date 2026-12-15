// Package category implements inventory_iface.v1.CategoryService. One RPC per
// file; this file holds the struct + constructor, helpers.go the shared rules.
//
// A category groups the catalog in exactly two levels: a group (no parent)
// and the sub-categories under it. See migration 00070.
package category

import "gorm.io/gorm"

type CategoryService struct {
	db *gorm.DB
}

func NewCategoryService(db *gorm.DB) *CategoryService {
	return &CategoryService{db: db}
}
