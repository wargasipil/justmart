// Package table implements pos_iface.v1.TableService (Meja, card R7; mockups
// resto_meja_1 and resto_split_1): the restaurant's areas and tables per
// outlet (warehouse), and the floor actions on a table's open bills: open,
// move, merge, split per menu / portion, split equally, ask for the bill,
// close. An open bill is a DRAFT sale with a table_id; the bills' lines,
// totals and payment stay SaleService's (AddItem, SendSale, CompleteSale,
// PayBillPart). Restaurant only (business/gate.go).
//
// One RPC per file; helpers.go holds the shared rules and the read model.
package table

import (
	"gorm.io/gorm"

	"github.com/justmart/backend/internal/service/sale"
)

type TableService struct {
	db    *gorm.DB
	sales *sale.SaleService
}

func NewTableService(db *gorm.DB, sales *sale.SaleService) *TableService {
	return &TableService{db: db, sales: sales}
}
