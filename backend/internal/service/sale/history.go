package sale

import (
	"context"

	"connectrpc.com/connect"
	"gorm.io/gorm"

	posifacev1 "github.com/justmart/backend/gen/pos_iface/v1"
	"github.com/justmart/backend/internal/auth"
	"github.com/justmart/backend/internal/errs"
	"github.com/justmart/backend/internal/history"
	"github.com/justmart/backend/internal/model"
	"github.com/justmart/backend/internal/service/common"
)

// Riwayat (card HS1): each thing a person does on an order writes one
// history line in its own transaction. docs/history.md lists the actions.

// recordSale writes one line on a sale, done by the request's user.
func recordSale(ctx context.Context, tx *gorm.DB, saleID, action string, detail any) error {
	if err := history.Record(ctx, tx, history.DocSale, saleID, action, detail); err != nil {
		return connect.NewError(connect.CodeInternal, err)
	}
	return nil
}

// recordSaleBy writes one line done by caller (paths that hold the caller
// but whose context may not carry it).
func recordSaleBy(tx *gorm.DB, caller auth.Principal, saleID, action string, detail any) error {
	if err := history.RecordBy(tx, caller.UserID, caller.Role, history.DocSale, saleID, action, detail); err != nil {
		return connect.NewError(connect.CodeInternal, err)
	}
	return nil
}

// accountName is a money account's name ("" = none).
func accountName(tx *gorm.DB, id string) string {
	if id == "" {
		return ""
	}
	var name string
	if err := tx.Table("financial_accounts").Select("name").Where("id = ?", id).Limit(1).Scan(&name).Error; err != nil {
		return ""
	}
	return name
}

// takingsAccountName is the account the sale's money went into (the channel's
// wallet for an ojol order, else the warehouse's takings account).
func takingsAccountName(tx *gorm.DB, sale *model.Sale, source string) string {
	if common.Deref(sale.ChannelID) != "" {
		return accountName(tx, common.Deref(sale.ChannelAccountID))
	}
	id, err := common.TakingsAccount(tx, common.Deref(sale.WarehouseID), source)
	if err != nil {
		return ""
	}
	return accountName(tx, id)
}

// recordSaleCreated is "Pesanan dibuat" (paid at the till, or Tempo with its
// down payment, what is left and the due date), written when the sale
// completes (CompleteSale, or PayBillPart's last part).
func recordSaleCreated(tx *gorm.DB, caller auth.Principal, sale *model.Sale, source string) error {
	var total int64
	if err := tx.Model(&model.Sale{}).Where("id = ?", sale.ID).Select("total").Scan(&total).Error; err != nil {
		return connect.NewError(connect.CodeInternal, err)
	}
	d := history.D{
		"sale_no": common.Deref(sale.SaleNo), "total": total, "source": source,
		"account": takingsAccountName(tx, sale, source), "lines": countLines(tx, sale.ID),
	}
	if sale.IsCredit {
		d["credit"] = true
		d["down_payment"] = sale.DownPayment
		d["remaining"] = total - sale.DownPayment
		d["due_date"] = sale.DueDate
	} else if source == paymentCash && sale.PaidAmount > total {
		d["change"] = sale.PaidAmount - total
	}
	if sale.ChannelName != "" {
		d["channel"] = sale.ChannelName
	}
	if len(sale.Tenders) > 0 {
		ts := make([]history.D, 0, len(sale.Tenders))
		for _, t := range sale.Tenders {
			ts = append(ts, history.D{"method": t.Method, "amount": t.Amount, "account": accountName(tx, common.Deref(t.AccountID))})
		}
		d["tenders"] = ts
	}
	return recordSaleBy(tx, caller, sale.ID, history.SaleCreated, d)
}

// recordSaleRefunded is "Refund N item · Rp": the lines, the reason, whether
// the goods went back to stock, and the money paid back (what was received:
// the total, or a Tempo sale's down payment + payments) and its account.
func recordSaleRefunded(tx *gorm.DB, caller auth.Principal, sale *model.Sale, items []model.SaleItem, reason string, restock bool) error {
	ids := make([]string, 0, len(items))
	for _, it := range items {
		ids = append(ids, it.ProductID)
	}
	var prods []struct{ ID, Name string }
	if err := tx.Table("products").Select("id", "name").Where("id IN ?", ids).Scan(&prods).Error; err != nil {
		return connect.NewError(connect.CodeInternal, err)
	}
	names := make(map[string]string, len(prods))
	for _, p := range prods {
		names[p.ID] = p.Name
	}
	lines := make([]history.D, 0, len(items))
	for _, it := range items {
		lines = append(lines, history.D{"product": names[it.ProductID], "qty": it.Qty, "unit": it.UnitName})
	}
	paidBack := sale.Total
	if sale.IsCredit {
		paidBack = sale.SettledAmount
	}
	source := common.Deref(sale.PaymentSource)
	return recordSaleBy(tx, caller, sale.ID, history.SaleRefunded, history.D{
		"items": lines, "count": len(items), "reason": reason, "restocked": restock,
		"amount": sale.Total, "paid_back": paidBack, "account": takingsAccountName(tx, sale, source),
	})
}

// recordReceiptPrinted is "Struk dicetak" ("dicetak ulang" when it was
// printed before: first = false).
func recordReceiptPrinted(ctx context.Context, tx *gorm.DB, saleID, channel string) error {
	var before int64
	if err := tx.Model(&history.Event{}).Where("doc_type = ? AND doc_id = ? AND action = ?",
		history.DocSale, saleID, history.SaleReceiptPrinted).Count(&before).Error; err != nil {
		return err
	}
	return recordSale(ctx, tx, saleID, history.SaleReceiptPrinted, history.D{"channel": channel, "first": before == 0})
}

func countLines(tx *gorm.DB, saleID string) int64 {
	var n int64
	_ = tx.Model(&model.SaleItem{}).Where("sale_id = ?", saleID).Count(&n).Error
	return n
}

// canOpenSale is GetSale's row rule: a Kasir / Apoteker opens their own sale
// or a shared open order; every other allowed role opens any.
func canOpenSale(caller auth.Principal, sale *model.Sale) bool {
	if caller.Role == "CASHIER" || caller.Role == "APOTEKER" {
		return sale.CashierUserID == caller.UserID || sharedOpenOrder(sale)
	}
	return true
}

// ListSaleEvents is an order's Riwayat (card HS1), newest first, paged,
// under GetSale's access rule.
func (s *SaleService) ListSaleEvents(
	ctx context.Context,
	req *connect.Request[posifacev1.ListSaleEventsRequest],
) (*connect.Response[posifacev1.ListSaleEventsResponse], error) {
	caller, err := auth.MustPrincipal(ctx)
	if err != nil {
		return nil, err
	}
	db := s.db.WithContext(ctx)
	var sale model.Sale
	if err := db.Where("id = ?", req.Msg.SaleId).Limit(1).Find(&sale).Error; err != nil {
		return nil, connect.NewError(connect.CodeInternal, err)
	}
	if sale.ID == "" {
		return nil, errSaleNotFound(req.Msg.SaleId)
	}
	if !canOpenSale(caller, &sale) {
		return nil, errs.NotAllowed("sale.not_own", "view_sale")
	}
	limit, offset := common.NormPage(req.Msg.Limit, req.Msg.Offset)
	events, total, err := history.List(db, history.DocSale, sale.ID, limit, offset)
	if err != nil {
		return nil, connect.NewError(connect.CodeInternal, err)
	}
	return connect.NewResponse(&posifacev1.ListSaleEventsResponse{Events: events, Total: int32(total)}), nil
}

// RecordReceiptShared logs a receipt the browser handed out itself (Kirim
// WA, a browser print) on the order's Riwayat.
func (s *SaleService) RecordReceiptShared(
	ctx context.Context,
	req *connect.Request[posifacev1.RecordReceiptSharedRequest],
) (*connect.Response[posifacev1.RecordReceiptSharedResponse], error) {
	caller, err := auth.MustPrincipal(ctx)
	if err != nil {
		return nil, err
	}
	channel := ""
	switch req.Msg.Channel {
	case posifacev1.ReceiptShareChannel_RECEIPT_SHARE_CHANNEL_WHATSAPP:
		channel = "WHATSAPP"
	case posifacev1.ReceiptShareChannel_RECEIPT_SHARE_CHANNEL_BROWSER_PRINT:
		channel = "BROWSER_PRINT"
	case posifacev1.ReceiptShareChannel_RECEIPT_SHARE_CHANNEL_BLUETOOTH:
		channel = "BLUETOOTH"
	default:
		return nil, errs.Required("sale.share_channel_required", "channel")
	}
	err = s.db.WithContext(ctx).Transaction(func(tx *gorm.DB) error {
		var sale model.Sale
		if err := tx.Where("id = ?", req.Msg.SaleId).Limit(1).Find(&sale).Error; err != nil {
			return connect.NewError(connect.CodeInternal, err)
		}
		if sale.ID == "" {
			return errSaleNotFound(req.Msg.SaleId)
		}
		if !canOpenSale(caller, &sale) {
			return errs.NotAllowed("sale.not_own", "view_sale")
		}
		if channel == "BROWSER_PRINT" || channel == "BLUETOOTH" {
			return recordReceiptPrinted(ctx, tx, sale.ID, channel)
		}
		return recordSaleBy(tx, caller, sale.ID, history.SaleReceiptShared, history.D{"channel": channel})
	})
	if err != nil {
		return nil, common.AsConnectErr(err)
	}
	return connect.NewResponse(&posifacev1.RecordReceiptSharedResponse{}), nil
}
