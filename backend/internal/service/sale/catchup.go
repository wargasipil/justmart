package sale

import (
	"fmt"
	"time"

	"gorm.io/gorm"

	"github.com/justmart/backend/internal/events"
	"github.com/justmart/backend/internal/model"
	"github.com/justmart/backend/internal/service/common"
)

// CatchUpResult is what CatchUp found written by a build without the event bus.
type CatchUpResult struct {
	Sales   int // completed sales announced now (sale_completed)
	Refunds int // refunds announced now (sale_refunded)
	Lots    int // lots whose cost may have changed (batch_cost_changed)
}

// Any reports whether CatchUp found anything.
func (r CatchUpResult) Any() bool { return r.Sales+r.Refunds+r.Lots > 0 }

// CatchUp announces, in tx, the sale changes an older build made on this database after `after` (the last moment a
// build with the event bus is known to have run: internal/catchup). Such a build (v1.7.0 after Pengaturan ▸ Pembaruan
// ▸ Kembalikan) completes and refunds sales with no outbox event, so neither the sale report tables nor Keuangan ever
// heard of them. CatchUp writes the events CompleteSale / RefundSale would have written, with the same payloads
// (the takings account is the warehouse's as of now), and the bus applies them the usual way once it starts:
// sale_report recomputes the cells (never counts twice) and Keuangan posts once per (kind, sale, account).
//
// A build with the bus writes a sale's event in the same transaction as the sale, so every sale it completed or
// refunded is at or before `after`; only an older build's are after it.
//
// It also gives those sales what migration 00072 gave every older sale: settled_amount = total (paid at the till),
// and announces batch_cost_changed for every lot edited after `after` (a cost correction on the older build changes
// the cost of goods of every sale of the lot; a lot edited for another reason recomputes to the same figures).
func CatchUp(tx *gorm.DB, after time.Time) (CatchUpResult, error) {
	var res CatchUpResult
	cut := common.FracEpoch(after)

	var completed []model.Sale
	if err := tx.Where("status IN ? AND completed_at IS NOT NULL AND "+common.FracEpochExpr(tx, "completed_at")+" > ?",
		[]string{saleStatusCompleted, saleStatusRefunded}, cut).
		Order("completed_at, id").Find(&completed).Error; err != nil {
		return res, fmt.Errorf("sale catch-up: completed sales: %w", err)
	}
	for i := range completed {
		s := &completed[i]
		if !s.IsCredit && s.SettledAmount == 0 && s.Total != 0 {
			if err := tx.Model(&model.Sale{}).Where("id = ?", s.ID).Update("settled_amount", gorm.Expr("total")).Error; err != nil {
				return res, fmt.Errorf("sale catch-up: settled amount: %w", err)
			}
		}
		source := common.Deref(s.PaymentSource)
		if source == paymentSplit {
			tenders, err := loadTenders(tx, s.ID)
			if err != nil {
				return res, fmt.Errorf("sale catch-up: tenders: %w", err)
			}
			s.Tenders = tenders
		}
		if err := enqueueSaleCompleted(tx, s, source, *s.CompletedAt, ""); err != nil {
			return res, fmt.Errorf("sale catch-up: announce sale %s: %w", s.ID, err)
		}
		res.Sales++
	}

	var refunded []model.Sale
	if err := tx.Where("status = ? AND refunded_at IS NOT NULL AND "+common.FracEpochExpr(tx, "refunded_at")+" > ?",
		saleStatusRefunded, cut).
		Order("refunded_at, id").Find(&refunded).Error; err != nil {
		return res, fmt.Errorf("sale catch-up: refunds: %w", err)
	}
	for i := range refunded {
		s := &refunded[i]
		if err := enqueueSaleRefunded(tx, s, *s.RefundedAt, ""); err != nil {
			return res, fmt.Errorf("sale catch-up: announce refund %s: %w", s.ID, err)
		}
		res.Refunds++
	}

	var lots []string
	if err := tx.Model(&model.Batch{}).Where(common.FracEpochExpr(tx, "updated_at")+" > ?", cut).
		Order("id").Pluck("id", &lots).Error; err != nil {
		return res, fmt.Errorf("sale catch-up: lots: %w", err)
	}
	for _, id := range lots {
		if _, err := events.Enqueue(tx, events.TopicBatchCostChanged, events.BatchCostChanged{BatchID: id}); err != nil {
			return res, fmt.Errorf("sale catch-up: announce lot %s: %w", id, err)
		}
		res.Lots++
	}
	return res, nil
}
