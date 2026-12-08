package finance

import (
	"time"

	financeifacev1 "github.com/justmart/backend/gen/finance_iface/v1"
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
	saleNo  map[string]string // sale id -> sale_no
	payPO   map[string]string // supplier payment id -> purchase order id
	poNo    map[string]string // purchase order id -> po_no
}

func entryToProto(e *model.FinancialAccountEntry, docs *entryDocs) *financeifacev1.AccountEntry {
	out := &financeifacev1.AccountEntry{
		Id:                e.ID,
		AccountId:         e.AccountID,
		Seq:               e.Seq,
		Kind:              kindToProto(e.Kind),
		Amount:            e.Amount,
		BalanceAfter:      e.BalanceAfter,
		OccurredAt:        e.OccurredAt.Unix(),
		Note:              e.Note,
		ActorId:           common.Deref(e.ActorID),
		GroupId:           common.Deref(e.GroupID),
		CounterAccountId:  common.Deref(e.CounterAccountID),
		SaleId:            common.Deref(e.SaleID),
		SupplierPaymentId: common.Deref(e.SupplierPaymentID),
		WarehouseId:       common.Deref(e.WarehouseID),
		CreatedAt:         e.CreatedAt.Unix(),
	}
	if docs != nil {
		out.SaleNo = docs.saleNo[out.SaleId]
		out.PurchaseOrderId = docs.payPO[out.SupplierPaymentId]
		out.PoNo = docs.poNo[out.PurchaseOrderId]
	}
	return out
}
