package sale

import (
	"errors"
	"time"

	posifacev1 "github.com/justmart/backend/gen/pos_iface/v1"
	"github.com/justmart/backend/internal/model"
	"github.com/justmart/backend/internal/service/common"
)

func saleToProto(s *model.Sale) *posifacev1.Sale {
	out := &posifacev1.Sale{
		Id:                s.ID,
		CashierUserId:     s.CashierUserID,
		Subtotal:          s.Subtotal,
		CartDiscount:      s.CartDiscount,
		CartDiscountType:  s.CartDiscountType,
		CartDiscountValue: s.CartDiscountValue,
		Total:             s.Total,
		PaidAmount:        s.PaidAmount,
		BiayaJasa:         s.BiayaJasa,
		Status:            saleStatusToProto(s.Status),
		CreatedAt:         s.CreatedAt.Unix(),
		PaymentSource:     paymentSourceFromString(common.Deref(s.PaymentSource)),
	}
	if s.SaleNo != nil {
		out.SaleNo = *s.SaleNo
	}
	if s.CustomerID != nil {
		out.CustomerId = *s.CustomerID
	}
	if s.BranchID != nil {
		out.BranchId = *s.BranchID
	}
	if s.WarehouseID != nil {
		out.WarehouseId = *s.WarehouseID
	}
	if s.PrescriptionID != nil {
		out.PrescriptionId = *s.PrescriptionID
	}
	if s.CompletedAt != nil {
		out.CompletedAt = s.CompletedAt.Unix()
	}
	if s.RefundedAt != nil {
		out.RefundedAt = s.RefundedAt.Unix()
	}
	out.RefundAmount = s.RefundAmount
	out.RefundReason = s.RefundReason
	out.RefundRestocked = s.RefundRestocked
	out.IsCredit = s.IsCredit
	out.DueDate = s.DueDate
	out.DownPayment = s.DownPayment
	out.SettledAmount = s.SettledAmount
	out.Outstanding = saleOutstanding(s)
	out.PaymentStatus = salePaymentStatus(s, localToday(time.Now()))
	out.ServiceCharge = s.ServiceCharge
	out.ServiceChargeBp = s.ServiceChargeBP
	if s.SentAt != nil {
		out.SentAt = s.SentAt.Unix()
	}
	if s.ServedAt != nil {
		out.ServedAt = s.ServedAt.Unix()
	}
	out.QueueNo = s.QueueNo
	out.OrderName = s.OrderName
	out.OrderType = orderTypeFromString(s.OrderType)
	out.ChannelId = common.Deref(s.ChannelID)
	out.ChannelName = s.ChannelName
	out.ChannelRef = s.ChannelRef
	out.ChannelCommission = s.ChannelCommission
	out.ChannelAccountId = common.Deref(s.ChannelAccountID)
	out.ShiftId = common.Deref(s.ShiftID)
	out.RefundShiftId = common.Deref(s.RefundShiftID)
	out.RefundedBy = common.Deref(s.RefundedBy)
	out.TableId = common.Deref(s.TableID)
	out.GuestCount = s.GuestCount
	out.BillLabel = s.BillLabel
	out.WaiterUserId = common.Deref(s.WaiterUserID)
	if s.BillRequestedAt != nil {
		out.BillRequestedAt = s.BillRequestedAt.Unix()
	}
	out.SplitParts = s.SplitParts
	if s.SplitParts > 0 {
		var paid int64
		for i := range s.Tenders {
			if s.Tenders[i].PartNo > 0 {
				out.PartsPaid++
				paid += s.Tenders[i].Amount
			}
		}
		if s.Status == saleStatusDraft {
			out.NextPartAmount = common.NextPartAmount(s.Total, paid, s.SplitParts, out.PartsPaid)
		}
	}
	for i := range s.Items {
		out.Items = append(out.Items, saleItemToProto(&s.Items[i]))
	}
	for i := range s.Tenders {
		out.Tenders = append(out.Tenders, tenderToProto(&s.Tenders[i]))
	}
	return out
}

func saleItemToProto(i *model.SaleItem) *posifacev1.SaleItem {
	out := &posifacev1.SaleItem{
		Id:                i.ID,
		SaleId:            i.SaleID,
		ProductId:         i.ProductID,
		Qty:               i.Qty,
		UnitPriceSnapshot: i.UnitPriceSnapshot,
		LineDiscount:      i.LineDiscount,
		DiscountType:      i.DiscountType,
		DiscountValue:     i.DiscountValue,
		DiscountPerItem:   i.DiscountPerItem,
		DiscountManual:    i.DiscountManual,
		LineTotal:         i.LineTotal,
		UnitName:          i.UnitName,
		UnitFactor:        i.UnitFactor,
		BaseQty:           i.BaseQty,
		ListPriceSnapshot: i.ListPriceSnapshot,
		TierMinQty:        i.TierMinQty,
		Note:              i.Note,
		OptionsPrice:      i.OptionsPrice,
		FiredQty:          i.FiredQty,
		ChannelPriced:     i.ChannelPriced,
	}
	for _, o := range i.Options {
		out.Options = append(out.Options, &posifacev1.SaleItemOption{
			OptionId:   common.Deref(o.OptionID),
			GroupName:  o.GroupName,
			Name:       o.Name,
			PriceDelta: o.PriceDelta,
		})
	}
	if i.BatchID != nil {
		out.BatchId = *i.BatchID
	}
	if i.ProductUnitID != nil {
		out.ProductUnitId = *i.ProductUnitID
	}
	return out
}

func saleStatusToString(s posifacev1.SaleStatus) string {
	switch s {
	case posifacev1.SaleStatus_SALE_STATUS_DRAFT:
		return saleStatusDraft
	case posifacev1.SaleStatus_SALE_STATUS_COMPLETED:
		return saleStatusCompleted
	case posifacev1.SaleStatus_SALE_STATUS_VOIDED:
		return saleStatusVoided
	case posifacev1.SaleStatus_SALE_STATUS_REFUNDED:
		return saleStatusRefunded
	default:
		return ""
	}
}

func saleStatusToProto(s string) posifacev1.SaleStatus {
	switch s {
	case saleStatusDraft:
		return posifacev1.SaleStatus_SALE_STATUS_DRAFT
	case saleStatusCompleted:
		return posifacev1.SaleStatus_SALE_STATUS_COMPLETED
	case saleStatusVoided:
		return posifacev1.SaleStatus_SALE_STATUS_VOIDED
	case saleStatusRefunded:
		return posifacev1.SaleStatus_SALE_STATUS_REFUNDED
	default:
		return posifacev1.SaleStatus_SALE_STATUS_UNSPECIFIED
	}
}

func paymentSourceToString(p posifacev1.PaymentSource) (string, error) {
	switch p {
	case posifacev1.PaymentSource_PAYMENT_SOURCE_CASH:
		return paymentCash, nil
	case posifacev1.PaymentSource_PAYMENT_SOURCE_NON_CASH:
		return paymentNonCash, nil
	default:
		return "", errors.New("payment_source required")
	}
}

func paymentSourceFromString(s string) posifacev1.PaymentSource {
	switch s {
	case paymentCash:
		return posifacev1.PaymentSource_PAYMENT_SOURCE_CASH
	case paymentNonCash:
		return posifacev1.PaymentSource_PAYMENT_SOURCE_NON_CASH
	case paymentSplit:
		return posifacev1.PaymentSource_PAYMENT_SOURCE_SPLIT
	default:
		return posifacev1.PaymentSource_PAYMENT_SOURCE_UNSPECIFIED
	}
}
