package finance

import (
	"time"

	financeifacev1 "github.com/justmart/backend/gen/finance_iface/v1"
	"github.com/justmart/backend/internal/history"
	"github.com/justmart/backend/internal/model"
	"github.com/justmart/backend/internal/service/common"
)

func typeToString(t financeifacev1.AccountType) string {
	switch t {
	case financeifacev1.AccountType_ACCOUNT_TYPE_CASH:
		return typeCash
	case financeifacev1.AccountType_ACCOUNT_TYPE_BANK:
		return typeBank
	case financeifacev1.AccountType_ACCOUNT_TYPE_EWALLET:
		return typeEwallet
	}
	return ""
}

func typeToProto(s string) financeifacev1.AccountType {
	switch s {
	case typeCash:
		return financeifacev1.AccountType_ACCOUNT_TYPE_CASH
	case typeBank:
		return financeifacev1.AccountType_ACCOUNT_TYPE_BANK
	case typeEwallet:
		return financeifacev1.AccountType_ACCOUNT_TYPE_EWALLET
	}
	return financeifacev1.AccountType_ACCOUNT_TYPE_UNSPECIFIED
}

func statusToProto(s string) financeifacev1.AccountStatus {
	if s == statusArchived {
		return financeifacev1.AccountStatus_ACCOUNT_STATUS_ARCHIVED
	}
	return financeifacev1.AccountStatus_ACCOUNT_STATUS_ACTIVE
}

var kindNames = map[financeifacev1.EntryKind]string{
	financeifacev1.EntryKind_ENTRY_KIND_OPENING_BALANCE:  kindOpening,
	financeifacev1.EntryKind_ENTRY_KIND_TRANSFER:         kindTransfer,
	financeifacev1.EntryKind_ENTRY_KIND_CAPITAL:          kindCapital,
	financeifacev1.EntryKind_ENTRY_KIND_ADJUSTMENT:       kindAdjustment,
	financeifacev1.EntryKind_ENTRY_KIND_SALE:             kindSale,
	financeifacev1.EntryKind_ENTRY_KIND_SALE_REFUND:      kindSaleRefund,
	financeifacev1.EntryKind_ENTRY_KIND_SUPPLIER_PAYMENT: kindSupplierPayment,
	financeifacev1.EntryKind_ENTRY_KIND_INCOME:           kindIncome,
	financeifacev1.EntryKind_ENTRY_KIND_EXPENSE:          kindExpense,
	financeifacev1.EntryKind_ENTRY_KIND_TRANSFER_FEE:     kindTransferFee,
	financeifacev1.EntryKind_ENTRY_KIND_RECEIVABLE:       kindReceivable,
	financeifacev1.EntryKind_ENTRY_KIND_FIXED_ASSET:      kindFixedAsset,
	financeifacev1.EntryKind_ENTRY_KIND_TAX_PAYMENT:      kindTaxPayment,
	financeifacev1.EntryKind_ENTRY_KIND_SUPPLIER_REFUND:  kindSupplierRefund,
}

func categoryKindToString(k financeifacev1.CategoryKind) string {
	switch k {
	case financeifacev1.CategoryKind_CATEGORY_KIND_INCOME:
		return categoryIncome
	case financeifacev1.CategoryKind_CATEGORY_KIND_EXPENSE:
		return categoryExpense
	}
	return ""
}

func categoryKindToProto(s string) financeifacev1.CategoryKind {
	switch s {
	case categoryIncome:
		return financeifacev1.CategoryKind_CATEGORY_KIND_INCOME
	case categoryExpense:
		return financeifacev1.CategoryKind_CATEGORY_KIND_EXPENSE
	}
	return financeifacev1.CategoryKind_CATEGORY_KIND_UNSPECIFIED
}

func categoryToProto(c *model.FinanceCategory) *financeifacev1.FinanceCategory {
	return &financeifacev1.FinanceCategory{
		Id:        c.ID,
		Kind:      categoryKindToProto(c.Kind),
		Name:      c.Name,
		Active:    c.Active,
		CreatedAt: c.CreatedAt.Unix(),
		UpdatedAt: c.UpdatedAt.Unix(),
	}
}

func closingToProto(c *model.FinanceBookClosing) *financeifacev1.BookClosing {
	return &financeifacev1.BookClosing{
		Id:                    c.ID,
		Reopen:                c.Reopen,
		ClosedThrough:         c.ClosedThrough,
		PreviousClosedThrough: c.PreviousClosedThrough,
		Reason:                c.Reason,
		ActorId:               c.ActorID,
		CreatedAt:             c.CreatedAt.Unix(),
	}
}

func kindToString(k financeifacev1.EntryKind) string { return kindNames[k] }

func kindToProto(s string) financeifacev1.EntryKind {
	for k, v := range kindNames {
		if v == s {
			return k
		}
	}
	return financeifacev1.EntryKind_ENTRY_KIND_UNSPECIFIED
}

func unix(t *time.Time) int64 {
	if t == nil || t.IsZero() {
		return 0
	}
	return t.Unix()
}

func accountToProto(a *model.FinancialAccount, warehouseUse int32) *financeifacev1.FinancialAccount {
	return &financeifacev1.FinancialAccount{
		Id:                a.ID,
		Type:              typeToProto(a.Type),
		Name:              a.Name,
		Provider:          a.Provider,
		AccountNumber:     a.AccountNumber,
		HolderName:        a.HolderName,
		Description:       a.Description,
		Status:            statusToProto(a.Status),
		Balance:           a.Balance,
		ReconciledAt:      unix(a.ReconciledAt),
		CreatedAt:         a.CreatedAt.Unix(),
		UpdatedAt:         a.UpdatedAt.Unix(),
		WarehouseUseCount: warehouseUse,
	}
}

// entryDocs are the document numbers shown on a statement line.
type entryDocs struct {
	saleNo  map[string]string    // sale id -> sale_no
	payPO   map[string]string    // supplier payment id -> purchase order id
	poNo    map[string]string    // purchase order id -> po_no
	catName map[string]string    // category id -> name
	undone  map[string]string    // entry id -> the entry that reversed it
	actor   map[string]actorRef  // user id -> name + role ("Oleh", card HS1)
	refund  map[string]refundRef // supplier refund id -> its supplier + return (card RF1)
}

func entryToProto(e *model.FinancialAccountEntry, docs *entryDocs) *financeifacev1.AccountEntry {
	out := &financeifacev1.AccountEntry{
		Id:                 e.ID,
		AccountId:          e.AccountID,
		Seq:                e.Seq,
		Kind:               kindToProto(e.Kind),
		Amount:             e.Amount,
		BalanceAfter:       e.BalanceAfter,
		OccurredAt:         e.OccurredAt.Unix(),
		Note:               e.Note,
		ActorId:            common.Deref(e.ActorID),
		GroupId:            common.Deref(e.GroupID),
		CounterAccountId:   common.Deref(e.CounterAccountID),
		SaleId:             common.Deref(e.SaleID),
		SupplierPaymentId:  common.Deref(e.SupplierPaymentID),
		WarehouseId:        common.Deref(e.WarehouseID),
		CreatedAt:          e.CreatedAt.Unix(),
		CategoryId:         common.Deref(e.CategoryID),
		Counterparty:       e.Counterparty,
		ReversalOfId:       common.Deref(e.ReversalOf),
		OriginalOccurredAt: unix(e.OriginalOccurredAt),
		SalePaymentId:      common.Deref(e.SalePaymentID),
		FixedAssetId:       common.Deref(e.FixedAssetID),
		TaxPaymentId:       common.Deref(e.TaxPaymentID),
		SupplierRefundId:   common.Deref(e.SupplierRefundID),
	}
	if docs != nil {
		out.SaleNo = docs.saleNo[out.SaleId]
		out.PurchaseOrderId = docs.payPO[out.SupplierPaymentId]
		out.PoNo = docs.poNo[out.PurchaseOrderId]
		out.CategoryName = docs.catName[out.CategoryId]
		out.ReversedById = docs.undone[out.Id]
		if a, ok := docs.actor[out.ActorId]; ok {
			out.ActorName = a.Name
			out.ActorRole = history.RoleToProto(a.Role)
		}
		if r, ok := docs.refund[out.SupplierRefundId]; ok {
			out.SupplierId, out.SupplierName = r.SupplierID, r.SupplierName
			out.PurchaseReturnId, out.ReturnNo = common.Deref(r.ReturnID), common.Deref(r.ReturnNo)
		}
	}
	return out
}
