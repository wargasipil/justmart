package finance

import (
	"time"

	"connectrpc.com/connect"
	"gorm.io/gorm"

	"github.com/justmart/backend/internal/model"
	"github.com/justmart/backend/internal/service/common"
)

// Saluran penjualan (card R9): an ojol order is paid by its platform into
// the channel's account (the wallet), which keeps its commission. Keuangan
// posts the order's total as the SALE and the commission as an EXPENSE
// "Komisi ojol" on the same account, so the wallet shows what the platform
// really pays out and Laba rugi shows the commission as a cost. A refund pays
// the total back and reverses the commission entry.

// categoryChannelCommission is the expense category the commission posts
// into. It is made the first time a commission is posted (not seeded: a
// pharmacy or a shop never sees it).
const categoryChannelCommission = "00000000-0000-4000-8000-00000000fc21"

// channelCommissionName is the category's name (Indonesian, like every
// seeded category).
const channelCommissionName = "Komisi ojol"

// channelCommissionCategory finds (or makes) the commission category: by id,
// else one of that name the shop made itself.
func channelCommissionCategory(tx *gorm.DB) (string, error) {
	var c model.FinanceCategory
	if err := tx.Where("id = ?", categoryChannelCommission).Limit(1).Find(&c).Error; err != nil {
		return "", err
	}
	if c.ID != "" {
		return c.ID, nil
	}
	if err := tx.Where("kind = ? AND lower(name) = ?", kindExpense, "komisi ojol").Limit(1).Find(&c).Error; err != nil {
		return "", err
	}
	if c.ID != "" {
		return c.ID, nil
	}
	now := time.Now()
	c = model.FinanceCategory{ID: categoryChannelCommission, Kind: kindExpense, Name: channelCommissionName, Active: true, CreatedAt: now, UpdatedAt: now}
	if err := tx.Create(&c).Error; err != nil {
		return "", err
	}
	return c.ID, nil
}

// postChannelCommission posts an ojol order's commission OUT of the account
// the platform paid into (once per sale and account).
func postChannelCommission(tx *gorm.DB, accountID, saleID, warehouseID, channel string, commission int64, at time.Time) error {
	if accountID == "" || commission <= 0 {
		return nil
	}
	cat, err := channelCommissionCategory(tx)
	if err != nil {
		return err
	}
	return postFromEvent(tx, accountID, entryArgs{
		Kind: kindExpense, Amount: -commission, OccurredAt: at, Note: channelNote(channel),
		SaleID: saleID, WarehouseID: warehouseID, CategoryID: cat,
	})
}

// reverseChannelCommission reverses a refunded ojol order's commission entry
// (a new EXPENSE of the opposite amount naming it, like Batalkan
// transaksi), once. Nothing was posted = nothing to reverse.
func reverseChannelCommission(tx *gorm.DB, accountID, saleID, channel string, at time.Time) error {
	if accountID == "" {
		return nil
	}
	var orig model.FinancialAccountEntry
	if err := tx.Where("kind = ? AND sale_id = ? AND account_id = ? AND reversal_of IS NULL AND sale_payment_id IS NULL", kindExpense, saleID, accountID).
		Order("seq").Limit(1).Find(&orig).Error; err != nil {
		return err
	}
	if orig.ID == "" {
		return nil
	}
	var done int64
	if err := tx.Model(&model.FinancialAccountEntry{}).Where("reversal_of = ?", orig.ID).Count(&done).Error; err != nil {
		return err
	}
	if done > 0 {
		return nil
	}
	acc, err := lockAccount(tx, accountID)
	if connect.CodeOf(err) == connect.CodeNotFound {
		return nil
	}
	if err != nil {
		return err
	}
	a := entryArgs{
		Kind: kindExpense, Amount: -orig.Amount, OccurredAt: at, Note: channelNote(channel),
		SaleID: saleID, WarehouseID: common.Deref(orig.WarehouseID), CategoryID: common.Deref(orig.CategoryID),
		ReversalOf: orig.ID,
	}
	openFrom, err := common.BooksOpenFrom(tx)
	if err != nil {
		return err
	}
	if !openFrom.IsZero() && a.OccurredAt.Before(openFrom) {
		o := a.OccurredAt
		a.OriginalOccurredAt = &o
		a.OccurredAt = openFrom
	}
	_, err = post(tx, acc, a)
	return err
}

func channelNote(channel string) string {
	if channel == "" {
		return channelCommissionName
	}
	return channelCommissionName + " " + channel
}
