package supplier

import (
	"context"
	"errors"

	"connectrpc.com/connect"
	"gorm.io/gorm"

	inventoryifacev1 "github.com/justmart/backend/gen/inventory_iface/v1"
	"github.com/justmart/backend/internal/errs"
	"github.com/justmart/backend/internal/model"
	"github.com/justmart/backend/internal/service/common"
)

// ArchiveSupplier hides a supplier from pickers. Refused (card BF2, v2.1.1)
// while something with them is still open, because an archived supplier's
// money drops out of sight (Bayar is hidden everywhere but its own page): an
// unpaid restock bill (supplier.has_unpaid_bills), a supplier return not yet
// finished (supplier.has_open_returns), or a supplier credit balance
// (supplier.has_credit). The first one found is named.
func (s *SupplierService) ArchiveSupplier(
	ctx context.Context,
	req *connect.Request[inventoryifacev1.ArchiveSupplierRequest],
) (*connect.Response[inventoryifacev1.ArchiveSupplierResponse], error) {
	sup, err := s.load(ctx, req.Msg.Id)
	if err != nil {
		return nil, err
	}
	if err := openItems(s.db.WithContext(ctx), sup); err != nil {
		return nil, err
	}
	if err := s.db.WithContext(ctx).Model(sup).Update("active", false).Error; err != nil {
		return nil, connect.NewError(connect.CodeInternal, err)
	}
	sup.Active = false
	return connect.NewResponse(&inventoryifacev1.ArchiveSupplierResponse{Supplier: supplierToProto(sup)}), nil
}

// openItems returns the typed refusal for the first open thing the supplier
// still has, or nil.
func openItems(db *gorm.DB, sup *model.Supplier) error {
	// Unpaid bills: a sent / received order still owing money.
	var bills struct {
		N   int64
		Sum int64
	}
	if err := db.Table("purchase_orders").
		Select("COUNT(*) AS n, COALESCE(SUM(ordered_total - paid_amount - returned_amount), 0) AS sum").
		Where("supplier_id = ? AND status NOT IN ? AND ordered_total - paid_amount - returned_amount > 0",
			sup.ID, []string{common.POStatusVoided, common.POStatusDraft}).
		Scan(&bills).Error; err != nil {
		return connect.NewError(connect.CodeInternal, err)
	}
	if bills.N > 0 {
		return supplierErr("supplier.has_unpaid_bills", &inventoryifacev1.SupplierServiceErr{
			Error: &inventoryifacev1.SupplierServiceErr_UnpaidBills{UnpaidBills: &inventoryifacev1.SupplierUnpaidBillsErr{
				SupplierId: sup.ID, SupplierName: sup.Name, OrderCount: int32(bills.N), OutstandingAmount: bills.Sum,
			}},
		})
	}
	// Open supplier returns: Disiapkan (goods held) or Dikirim (not settled).
	var open []struct {
		ReturnNo *string
	}
	if err := db.Table("purchase_returns").Select("return_no").
		Where("supplier_id = ? AND status IN ?", sup.ID, []string{"PREPARED", "SENT"}).
		Order("created_at, id").Scan(&open).Error; err != nil {
		return connect.NewError(connect.CodeInternal, err)
	}
	if len(open) > 0 {
		return supplierErr("supplier.has_open_returns", &inventoryifacev1.SupplierServiceErr{
			Error: &inventoryifacev1.SupplierServiceErr_OpenReturns{OpenReturns: &inventoryifacev1.SupplierOpenReturnsErr{
				SupplierId: sup.ID, SupplierName: sup.Name, ReturnCount: int32(len(open)), ReturnNo: common.Deref(open[0].ReturnNo),
			}},
		})
	}
	// Supplier credit (Saldo di pemasok): the newest entry's balance.
	var last model.SupplierCreditEntry
	err := db.Where("supplier_id = ?", sup.ID).Order("seq DESC").Limit(1).Take(&last).Error
	if err != nil && !errors.Is(err, gorm.ErrRecordNotFound) {
		return connect.NewError(connect.CodeInternal, err)
	}
	if err == nil && last.BalanceAfter > 0 {
		return supplierErr("supplier.has_credit", &inventoryifacev1.SupplierServiceErr{
			Error: &inventoryifacev1.SupplierServiceErr_CreditLeft{CreditLeft: &inventoryifacev1.SupplierCreditLeftErr{
				SupplierId: sup.ID, SupplierName: sup.Name, CreditAmount: last.BalanceAfter,
			}},
		})
	}
	return nil
}

func supplierErr(token string, e *inventoryifacev1.SupplierServiceErr) *connect.Error {
	return errs.New(connect.CodeFailedPrecondition, token, e)
}
