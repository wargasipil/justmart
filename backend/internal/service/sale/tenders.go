package sale

import (
	"context"

	"connectrpc.com/connect"
	"gorm.io/gorm"

	posifacev1 "github.com/justmart/backend/gen/pos_iface/v1"
	"github.com/justmart/backend/internal/events"
	"github.com/justmart/backend/internal/model"
	"github.com/justmart/backend/internal/service/common"
)

// Split payment (card R3, decision 9: restaurant only). A bill paid with
// several methods keeps one sale_tenders row per tender; the sale's
// payment_source is "SPLIT" and its paid_amount is what was handed over in
// all (so paid_amount - total is still the change, which only the cash
// tender gives).
const (
	paymentSplit = "SPLIT"

	tenderCash = "CASH"
	tenderQRIS = "QRIS"
	tenderCard = "CARD"
)

func tenderMethodToString(m posifacev1.TenderMethod) (string, bool) {
	switch m {
	case posifacev1.TenderMethod_TENDER_METHOD_CASH:
		return tenderCash, true
	case posifacev1.TenderMethod_TENDER_METHOD_QRIS:
		return tenderQRIS, true
	case posifacev1.TenderMethod_TENDER_METHOD_CARD:
		return tenderCard, true
	}
	return "", false
}

func tenderMethodFromString(s string) posifacev1.TenderMethod {
	switch s {
	case tenderCash:
		return posifacev1.TenderMethod_TENDER_METHOD_CASH
	case tenderQRIS:
		return posifacev1.TenderMethod_TENDER_METHOD_QRIS
	case tenderCard:
		return posifacev1.TenderMethod_TENDER_METHOD_CARD
	}
	return posifacev1.TenderMethod_TENDER_METHOD_UNSPECIFIED
}

// tenderSource is the takings account a tender's money goes to: cash to the
// warehouse's cash account, QRIS and card to its non-cash one.
func tenderSource(method string) string {
	if method == tenderCash {
		return paymentCash
	}
	return paymentNonCash
}

func tenderToProto(t *model.SaleTender) *posifacev1.SaleTender {
	return &posifacev1.SaleTender{
		Id:        t.ID,
		Method:    tenderMethodFromString(t.Method),
		Amount:    t.Amount,
		Received:  t.Received,
		AccountId: common.Deref(t.AccountID),
		PartNo:    t.PartNo,
	}
}

// parseTenders checks the tenders the till sent, before anything is written:
// the shop must be a restaurant, not a credit sale, every tender a known
// method with a positive amount, at most one cash tender, whose received
// cash (0 = exactly the amount) covers it. The sum is checked against the
// total later, once the total is recomputed.
func parseTenders(ctx context.Context, db *gorm.DB, in []*posifacev1.TenderInput, credit bool) ([]model.SaleTender, error) {
	if !common.IsRestaurant(ctx, db) {
		return nil, saleErr(connect.CodeFailedPrecondition, "sale.split_not_available", &posifacev1.SaleServiceErr{
			Error: &posifacev1.SaleServiceErr_SplitNotAvailable{SplitNotAvailable: &posifacev1.SplitNotAvailableErr{}},
		})
	}
	if credit {
		return nil, saleErr(connect.CodeInvalidArgument, "sale.split_with_credit", &posifacev1.SaleServiceErr{
			Error: &posifacev1.SaleServiceErr_SplitWithCredit{SplitWithCredit: &posifacev1.SplitWithCreditErr{}},
		})
	}
	out := make([]model.SaleTender, 0, len(in))
	cash := 0
	for i, t := range in {
		method, ok := tenderMethodToString(t.GetMethod())
		if !ok || t.GetAmount() <= 0 {
			return nil, errTenderInvalid()
		}
		received := t.GetAmount()
		if method == tenderCash {
			cash++
			if t.GetReceived() != 0 {
				if t.GetReceived() < t.GetAmount() {
					return nil, errPaidTooLow(t.GetReceived(), t.GetAmount())
				}
				received = t.GetReceived()
			}
		}
		out = append(out, model.SaleTender{
			Method: method, PaymentSource: tenderSource(method),
			Amount: t.GetAmount(), Received: received, SortOrder: int32(i),
		})
	}
	if cash > 1 {
		return nil, saleErr(connect.CodeInvalidArgument, "sale.split_one_cash", &posifacev1.SaleServiceErr{
			Error: &posifacev1.SaleServiceErr_SplitOneCash{SplitOneCash: &posifacev1.SplitOneCashErr{}},
		})
	}
	return out, nil
}

// saveTenders checks the tenders add up to the (recomputed) total, resolves
// each one's account as the warehouse sends its source now and writes them.
// Returns what was handed over in all (the sale's paid_amount).
func saveTenders(tx *gorm.DB, sale *model.Sale, tenders []model.SaleTender) (int64, error) {
	var total int64
	if err := tx.Model(&model.Sale{}).Where("id = ?", sale.ID).Select("total").Scan(&total).Error; err != nil {
		return 0, connect.NewError(connect.CodeInternal, err)
	}
	var sum, paid int64
	for _, t := range tenders {
		sum += t.Amount
		paid += t.Received
	}
	if sum != total {
		return 0, errSplitSumMismatch(connect.CodeInvalidArgument, sum, total)
	}
	wh := common.Deref(sale.WarehouseID)
	for i := range tenders {
		acc, err := common.TakingsAccount(tx, wh, tenders[i].PaymentSource)
		if err != nil {
			return 0, connect.NewError(connect.CodeInternal, err)
		}
		if acc != "" {
			tenders[i].AccountID = &acc
		}
		tenders[i].SaleID = sale.ID
		if err := tx.Create(&tenders[i]).Error; err != nil {
			return 0, connect.NewError(connect.CodeInternal, err)
		}
	}
	sale.Tenders = tenders
	return paid, nil
}

// tenderPostings sums a sale's tenders per Keuangan account (QRIS and card
// both go to the non-cash account: one entry). A tender with no account
// posts nothing, like a sale with none.
func tenderPostings(tenders []model.SaleTender) []events.AccountAmount {
	var out []events.AccountAmount
	idx := map[string]int{}
	for _, t := range tenders {
		acc := common.Deref(t.AccountID)
		if acc == "" {
			continue
		}
		if i, ok := idx[acc]; ok {
			out[i].Amount += t.Amount
			continue
		}
		idx[acc] = len(out)
		out = append(out, events.AccountAmount{AccountID: acc, Amount: t.Amount})
	}
	return out
}

// loadTenders reads a sale's tenders in their order.
func loadTenders(tx *gorm.DB, saleID string) ([]model.SaleTender, error) {
	var ts []model.SaleTender
	err := tx.Where("sale_id = ?", saleID).Order("sort_order").Find(&ts).Error
	return ts, err
}
