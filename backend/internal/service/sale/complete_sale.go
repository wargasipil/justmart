package sale

import (
	"context"
	"time"

	"connectrpc.com/connect"
	"gorm.io/gorm"

	posifacev1 "github.com/justmart/backend/gen/pos_iface/v1"
	"github.com/justmart/backend/internal/auth"
	"github.com/justmart/backend/internal/errs"
	"github.com/justmart/backend/internal/model"
	"github.com/justmart/backend/internal/service/common"
)

func (s *SaleService) CompleteSale(
	ctx context.Context,
	req *connect.Request[posifacev1.CompleteSaleRequest],
) (*connect.Response[posifacev1.CompleteSaleResponse], error) {
	caller, err := auth.MustPrincipal(ctx)
	if err != nil {
		return nil, err
	}
	credit := req.Msg.IsCredit
	// Split payment (restaurant only): the tenders replace payment_source
	// and paid_amount.
	var tenders []model.SaleTender
	split := len(req.Msg.Tenders) > 0
	if split {
		if tenders, err = parseTenders(ctx, s.db, req.Msg.Tenders, credit); err != nil {
			return nil, err
		}
	}
	paymentStr, err := paymentSourceToString(req.Msg.PaymentSource)
	if split {
		// One tender (Kasir resto: Tunai, QRIS or Kartu alone) is not a
		// split: the sale keeps that tender's source (cash / non-cash) and
		// the tender row says which method, for the receipt (card R5).
		paymentStr, err = paymentSplit, nil
		if len(tenders) == 1 {
			paymentStr = tenders[0].PaymentSource
		}
	}
	if err != nil {
		// A credit sale with no down payment takes no money now, so it
		// needs no payment source.
		if !credit || req.Msg.DownPayment != 0 {
			return nil, errs.Required("sale.payment_source_required", "payment_source")
		}
		paymentStr = ""
	}
	now := time.Now()

	err = s.db.WithContext(ctx).Transaction(func(tx *gorm.DB) error {
		sale, err := s.draftForUpdate(tx, req.Msg.SaleId)
		if err != nil {
			return err
		}
		return s.completeTx(ctx, tx, caller, sale, completeInput{
			credit: credit, split: split, paymentStr: paymentStr, paidAmount: req.Msg.PaidAmount,
			tenders: tenders, shiftID: req.Msg.ShiftId, dueDate: req.Msg.DueDate, downPayment: req.Msg.DownPayment,
		}, now)
	})
	if err != nil {
		return nil, common.AsConnectErr(err)
	}

	sale, err := s.loadFull(ctx, req.Msg.SaleId)
	if err != nil {
		return nil, err
	}
	out, err := s.fullToProto(ctx, sale)
	if err != nil {
		return nil, err
	}
	return connect.NewResponse(&posifacev1.CompleteSaleResponse{Sale: out}), nil
}

// completeInput is what CompleteSale was asked: the payment, the tenders of a
// split (tendersSaved: they are already on the bill, the paid parts of a Bagi
// rata bill, card R7), the till's shift and a credit sale's terms.
type completeInput struct {
	credit       bool
	split        bool
	paymentStr   string
	paidAmount   int64
	tenders      []model.SaleTender
	tendersSaved bool
	shiftID      string
	dueDate      string
	downPayment  int64
}

// completeTx finishes the locked DRAFT sale in tx: stock out (FEFO, recipes),
// totals, payment, sale number, the kitchen and Keuangan's event. Shared by
// CompleteSale and PayBillPart's last part.
func (s *SaleService) completeTx(ctx context.Context, tx *gorm.DB, caller auth.Principal, sale *model.Sale, in completeInput, now time.Time) error {
	credit, split, paymentStr, tenders := in.credit, in.split, in.paymentStr, in.tenders
	var err error
	{
		var items []model.SaleItem
		if err := tx.Where("sale_id = ?", sale.ID).Order("created_at").Find(&items).Error; err != nil {
			return connect.NewError(connect.CodeInternal, err)
		}
		if len(items) == 0 {
			return errCartEmpty()
		}

		// Pharmacy: re-assert Rx coverage at completion (per distinct product) so
		// a DRAFT built while the gate was off — retail mode at add-time, then a
		// switch to pharmacy mode (license re-applied on boot; drafts survive) —
		// can't finalize an Rx-required product with no covering prescription.
		// No-op in retail / for non-Rx products (assertRxCovers is mode+flag gated).
		seenRx := make(map[string]struct{}, len(items))
		for i := range items {
			pid := items[i].ProductID
			if _, ok := seenRx[pid]; ok {
				continue
			}
			seenRx[pid] = struct{}{}
			if err := s.assertRxCovers(ctx, tx, sale, pid); err != nil {
				return err
			}
		}

		// Saluran penjualan (card R9): an ojol order with a channel is paid by
		// the platform, into the channel's account: no tenders, no Tempo, no
		// change. It is a non-cash sale for the drawer.
		var ch *model.SalesChannel
		ch, err = common.SaleChannel(tx, sale)
		if err != nil {
			return connect.NewError(connect.CodeInternal, err)
		}
		if ch != nil {
			if split || credit {
				return saleErr(connect.CodeFailedPrecondition, ChannelPaidByPlatformToken, &posifacev1.SaleServiceErr{
					Error: &posifacev1.SaleServiceErr_ChannelPaidByPlatform{ChannelPaidByPlatform: &posifacev1.ChannelPaidByPlatformErr{ChannelName: ch.Name}},
				})
			}
			paymentStr = paymentNonCash
		}

		// Credit sale ("Tempo"): a known customer, a due date from today on,
		// and a down payment from 0 (none, the usual case) up to below the
		// total. Only the down payment is taken now, so a cash credit sale
		// needs paid_amount >= down_payment. A sale of Rp 0 owes nothing, so
		// it cannot be Tempo: it gets its own error (card TP1), not "the down
		// payment must be below the total" for a down payment of 0.
		var dueDate string
		if credit {
			if sale.Total <= 0 {
				return saleErr(connect.CodeFailedPrecondition, "sale.credit_total_zero", &posifacev1.SaleServiceErr{
					Error: &posifacev1.SaleServiceErr_CreditTotalZero{CreditTotalZero: &posifacev1.CreditTotalZeroErr{}},
				})
			}
			if common.Deref(sale.CustomerID) == "" {
				return saleErr(connect.CodeFailedPrecondition, "sale.credit_customer_required", &posifacev1.SaleServiceErr{
					Error: &posifacev1.SaleServiceErr_CreditCustomerRequired{CreditCustomerRequired: &posifacev1.CreditCustomerRequiredErr{}},
				})
			}
			if dueDate, err = parseDueDate(in.dueDate, now); err != nil {
				return err
			}
			if in.downPayment < 0 || in.downPayment >= sale.Total {
				return saleErr(connect.CodeInvalidArgument, "sale.credit_down_payment_invalid", &posifacev1.SaleServiceErr{
					Error: &posifacev1.SaleServiceErr_CreditDownPaymentInvalid{CreditDownPaymentInvalid: &posifacev1.CreditDownPaymentInvalidErr{
						DownPaymentAmount: in.downPayment, TotalAmount: sale.Total,
					}},
				})
			}
			if paymentStr == paymentCash && in.paidAmount < in.downPayment {
				return errPaidTooLow(in.paidAmount, in.downPayment)
			}
		} else if !split && paymentStr == paymentCash && in.paidAmount < sale.Total {
			// Cash requires paid_amount >= total. Non-cash settles externally.
			return errPaidTooLow(in.paidAmount, sale.Total)
		}

		// FEFO consumes stock from the sale's warehouse only.
		saleWh := common.Deref(sale.WarehouseID)

		// Buka / Tutup kasir (card R4): the till's open shift, which must be
		// open in this warehouse; none while "Wajib buka kasir" is on is
		// refused.
		requireShift, err := common.GetRequireShift(ctx, tx)
		if err != nil {
			return connect.NewError(connect.CodeInternal, err)
		}
		shiftID, err := common.TillShift(tx, in.shiftID, saleWh, requireShift)
		if err != nil {
			return err
		}

		// Expand the cart into what it takes out of stock (the recipe engine,
		// card R2): an item with a recipe draws its ingredients, any other
		// line draws itself. Every movement keeps the SALE LINE's id, so COGS
		// (SALE movements by sale_item_id) needs no change.
		cons, err := resolveConsumption(tx, items)
		if err != nil {
			return err
		}

		// Lock every lot of the CONSUMED products FOR UPDATE (deterministic id
		// order) BEFORE reading availability, so concurrent CompleteSale /
		// transfer / adjustment for the same lot serialize and can't oversell.
		if err := common.LockBatchesByProduct(tx, consumedProductIDs(cons)); err != nil {
			return connect.NewError(connect.CodeInternal, err)
		}

		// A lot whose expiry date has passed is never sold, in every business
		// type (pharmacy always; retail too since San's 2026-12-15 decision:
		// it used to sell FEFO including expired lots). It is still sellable
		// ON its expiry date (common.ExpiryPassed compares shop-local calendar
		// days), and a "does not expire" lot carries common.NoExpiryDate, so it
		// never trips this.
		//
		// Each instruction consumes its BASE-unit quantity across FEFO lots in
		// the sale's warehouse; a short plain line refuses the sale, a short
		// recipe ingredient goes minus (decision 2, see consume).
		for _, c := range cons {
			if err := consume(tx, c, saleWh, caller.UserID, now); err != nil {
				return err
			}
		}

		// Pharmacy: accrue dispensed_qty against the attached Rx (no-op if none).
		// With the gate off the Rx records what it covered and the rest sells plain.
		strictRx, err := rxGateOn(ctx, tx)
		if err != nil {
			return err
		}
		if err := s.incrementRxDispensed(tx, sale, items, strictRx); err != nil {
			return err
		}

		// Recompute totals from the now-allocated sale_items.
		if err := recomputeSaleTotals(tx, sale.ID); err != nil {
			return err
		}

		// Split payment: the tenders must add up to the recomputed total; the
		// money handed over in all is the sale's paid_amount.
		paidAmount := in.paidAmount
		if split && in.tendersSaved {
			if paidAmount, err = checkSavedTenders(tx, sale, tenders); err != nil {
				return err
			}
		} else if split {
			if paidAmount, err = saveTenders(tx, sale, tenders); err != nil {
				return err
			}
		}

		// The platform pays the total, and keeps its commission of it.
		var commission int64
		if ch != nil {
			var total int64
			if err := tx.Model(&model.Sale{}).Where("id = ?", sale.ID).Select("total").Scan(&total).Error; err != nil {
				return connect.NewError(connect.CodeInternal, err)
			}
			paidAmount = total
			commission = common.ChannelCommission(total, ch.CommissionBP, ch.CommissionFee)
		}

		// Restaurant: a counter order gets the day's queue number when it
		// is paid, unless it was sent to the kitchen with one already.
		queueNo := sale.QueueNo
		if queueNo == 0 && common.IsRestaurant(ctx, s.db) {
			if queueNo, err = common.NextQueueNo(tx, saleWh, now); err != nil {
				return connect.NewError(connect.CodeInternal, err)
			}
		}

		// Assign per-year sale_no.
		saleNo, err := assignSaleNo(tx, now)
		if err != nil {
			return connect.NewError(connect.CodeInternal, err)
		}

		updates := map[string]any{
			"sale_no":      saleNo,
			"paid_amount":  paidAmount,
			"status":       saleStatusCompleted,
			"completed_at": now,
			"queue_no":     queueNo,
		}
		if shiftID != nil {
			updates["shift_id"] = *shiftID
		}
		if ch != nil {
			updates["channel_name"] = ch.Name
			updates["channel_commission"] = commission
			updates["channel_account_id"] = ch.AccountID
			sale.ChannelName, sale.ChannelCommission, sale.ChannelAccountID = ch.Name, commission, ch.AccountID
		}
		if paymentStr != "" {
			updates["payment_source"] = paymentStr
		}
		if credit {
			updates["is_credit"] = true
			updates["due_date"] = dueDate
			updates["down_payment"] = in.downPayment
			updates["settled_amount"] = in.downPayment
		} else {
			// Paid in full at the till (total as recomputed above).
			updates["settled_amount"] = gorm.Expr("total")
		}
		if err := tx.Model(sale).Updates(updates).Error; err != nil {
			return connect.NewError(connect.CodeInternal, err)
		}
		sale.Status = saleStatusCompleted
		sale.CompletedAt = &now
		sale.SaleNo = &saleNo
		if paymentStr != "" {
			sale.PaymentSource = &paymentStr
		}
		sale.PaidAmount = paidAmount
		sale.QueueNo = queueNo
		sale.IsCredit = credit
		sale.DownPayment = in.downPayment

		// Kasir resto (card R5): paying a restaurant order sends the kitchen
		// whatever it has not had yet ("Bayar & kirim ke dapur"; an order
		// sent unpaid before has nothing new unless dishes were added).
		if common.IsRestaurant(ctx, s.db) {
			if err := fireKitchen(tx, sale, caller.UserID, true, now); err != nil {
				return err
			}
		}

		// Keuangan: announce the takings in THIS transaction (outbox), so the
		// sale and its event commit together. The total is re-read because
		// recomputeSaleTotals wrote it; the account is the one the warehouse
		// sends this payment source to right now ("" = not set up). A credit
		// sale announces only its down payment: the rest is owed, not taken.
		if err := enqueueSaleCompleted(tx, sale, paymentStr, now, caller.UserID); err != nil {
			return err
		}
		// Riwayat: "Pesanan dibuat" by whoever pressed Bayar (card HS1).
		return recordSaleCreated(tx, caller, sale, paymentStr)
	}
}
