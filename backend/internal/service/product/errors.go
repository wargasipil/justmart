package product

import (
	"sort"

	"connectrpc.com/connect"
	"gorm.io/gorm"

	inventoryifacev1 "github.com/justmart/backend/gen/inventory_iface/v1"
	"github.com/justmart/backend/internal/errs"
	"github.com/justmart/backend/internal/model"
)

// The product service's typed errors (docs/errors.md): the cases of
// ProductServiceErr this package sends more than once. One-off ones are built
// where they happen.

func productErr(code connect.Code, token string, e *inventoryifacev1.ProductServiceErr) *connect.Error {
	return errs.New(code, token, e)
}

// skuTakenErr returns product.sku_taken naming the product that already has
// sku (excludeID = the product being edited), or nil when sku is free. The
// lookup is the same engine-agnostic pre-check ExistsBy did (the UNIQUE index
// backstops a race).
func skuTakenErr(tx *gorm.DB, sku, excludeID string) error {
	q := tx.Model(&model.Product{}).Select("id", "name").Where("sku = ?", sku)
	if excludeID != "" {
		q = q.Where("id <> ?", excludeID)
	}
	var other model.Product
	res := q.Limit(1).Find(&other)
	if res.Error != nil {
		return connect.NewError(connect.CodeInternal, res.Error)
	}
	if res.RowsAffected == 0 {
		return nil
	}
	return productErr(connect.CodeAlreadyExists, "product.sku_taken", &inventoryifacev1.ProductServiceErr{
		Error: &inventoryifacev1.ProductServiceErr_SkuTaken{
			SkuTaken: &inventoryifacev1.SkuTakenErr{Sku: sku, ProductId: other.ID, ProductName: other.Name},
		},
	})
}

func errPrintingNotWired() *connect.Error {
	return productErr(connect.CodeFailedPrecondition, "product.printing_not_wired", &inventoryifacev1.ProductServiceErr{
		Error: &inventoryifacev1.ProductServiceErr_PrintingNotWired{PrintingNotWired: &inventoryifacev1.PrintingNotWiredErr{}},
	})
}

func errSkuNotPrintable(p *model.Product) *connect.Error {
	return productErr(connect.CodeFailedPrecondition, "product.sku_not_printable", &inventoryifacev1.ProductServiceErr{
		Error: &inventoryifacev1.ProductServiceErr_SkuNotPrintable{
			SkuNotPrintable: &inventoryifacev1.SkuNotPrintableErr{Sku: p.SKU, ProductId: p.ID, ProductName: p.Name},
		},
	})
}

// errSkuTooWide: widthMM is the paper width the label was laid out for, in
// millimetres (58 or 80; printer.PaperMMForWidth), never the receipt width in
// characters: the message reads "kertas {{paperWidthMm}} mm".
func errSkuTooWide(p *model.Product, widthMM int) *connect.Error {
	return productErr(connect.CodeFailedPrecondition, "product.sku_too_wide_for_paper", &inventoryifacev1.ProductServiceErr{
		Error: &inventoryifacev1.ProductServiceErr_SkuTooWideForPaper{
			SkuTooWideForPaper: &inventoryifacev1.SkuTooWideForPaperErr{
				Sku: p.SKU, ProductId: p.ID, ProductName: p.Name, PaperWidthMm: int32(widthMM),
			},
		},
	})
}

// allowedProductImageTypeList is the accepted content types, sorted, for an
// InvalidFieldErr's `allowed`.
func allowedProductImageTypeList() []string {
	out := make([]string, 0, len(allowedProductImageTypes))
	for t, ok := range allowedProductImageTypes {
		if ok {
			out = append(out, t)
		}
	}
	sort.Strings(out)
	return out
}
