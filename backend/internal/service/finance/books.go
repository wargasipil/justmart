package finance

import (
	"errors"
	"time"

	"connectrpc.com/connect"
	"gorm.io/gorm"

	"github.com/justmart/backend/internal/model"
	"github.com/justmart/backend/internal/service/common"
)

// Shared by GetBooks / CloseBooks / ReopenBooks / ListBookClosings.

// lockBooks reads the finance_books row FOR UPDATE, creating it when a
// database somehow lacks it (it is seeded by migration 00071).
func lockBooks(tx *gorm.DB) (*model.FinanceBooks, error) {
	var b model.FinanceBooks
	err := common.RowLock(tx).Where("id = 1").First(&b).Error
	if errors.Is(err, gorm.ErrRecordNotFound) {
		b = model.FinanceBooks{ID: 1}
		if err := tx.Create(&b).Error; err != nil {
			return nil, connect.NewError(connect.CodeInternal, err)
		}
		return &b, nil
	}
	if err != nil {
		return nil, connect.NewError(connect.CodeInternal, err)
	}
	return &b, nil
}

// parseClosedThrough checks a "YYYY-MM-DD" date.
func parseClosedThrough(s string) (time.Time, error) {
	d, err := time.ParseInLocation(common.ClosedThroughLayout, s, time.Local)
	if err != nil {
		return time.Time{}, common.TokenError(connect.CodeInvalidArgument, "finance.close_date_invalid")
	}
	return d, nil
}

// moveBooks sets closed_through and logs the action, in the caller's tx.
func (s *FinanceService) moveBooks(tx *gorm.DB, b *model.FinanceBooks, to string, reopen bool,
	reason, actor string) (*model.FinanceBookClosing, error) {
	now := s.now()
	row := model.FinanceBookClosing{
		Reopen:                reopen,
		ClosedThrough:         to,
		PreviousClosedThrough: b.ClosedThrough,
		Reason:                reason,
		ActorID:               actor,
		CreatedAt:             now,
	}
	if err := tx.Create(&row).Error; err != nil {
		return nil, connect.NewError(connect.CodeInternal, err)
	}
	if err := tx.Model(&model.FinanceBooks{}).Where("id = 1").
		Updates(map[string]any{"closed_through": to, "updated_at": now}).Error; err != nil {
		return nil, connect.NewError(connect.CodeInternal, err)
	}
	return &row, nil
}
