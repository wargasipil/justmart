package common

import (
	"testing"
	"time"

	"github.com/stretchr/testify/require"

	"github.com/justmart/backend/internal/model"
)

// acceptance: RESTO-18
func TestInSellWindow(t *testing.T) {
	at := func(wd time.Weekday, h, m int) time.Time {
		// 2026-12-14 is a Monday.
		d := time.Date(2026, 12, 14, h, m, 0, 0, time.Local)
		return d.AddDate(0, 0, (int(wd)+6)%7)
	}
	p := &model.Product{}
	require.True(t, InSellWindow(p, at(time.Sunday, 3, 0)))

	p.SellDays = 0b0011111 // Monday..Friday
	require.True(t, InSellWindow(p, at(time.Friday, 12, 0)))
	require.False(t, InSellWindow(p, at(time.Saturday, 12, 0)))

	p.SellDays, p.SellFrom, p.SellUntil = 0, "06:00", "10:00"
	require.True(t, InSellWindow(p, at(time.Monday, 6, 0)))
	require.False(t, InSellWindow(p, at(time.Monday, 10, 0)))
	require.False(t, InSellWindow(p, at(time.Monday, 5, 59)))

	// Past midnight.
	p.SellFrom, p.SellUntil = "18:00", "02:00"
	require.True(t, InSellWindow(p, at(time.Monday, 23, 0)))
	require.True(t, InSellWindow(p, at(time.Monday, 1, 0)))
	require.False(t, InSellWindow(p, at(time.Monday, 12, 0)))

	p.SellFrom, p.SellUntil = "", ""
	p.SoldOut = true
	require.False(t, SellableNow(p, at(time.Monday, 12, 0)))
}

// acceptance: RESTO-13
func TestCostOf(t *testing.T) {
	c := Cost{Num: 14000, Den: 1000}
	require.Equal(t, int64(2800), c.Of(200))
	require.Equal(t, int64(14), c.PerUnit())
	half := Cost{Num: 38000, Den: 1000} // Rp 38 per ml
	require.Equal(t, int64(570), half.Of(15))
	require.Equal(t, int64(1), Cost{Num: 3, Den: 4}.Of(1)) // 0.75 rounds up
	require.Equal(t, int64(0), Cost{}.Of(10))
	require.False(t, Cost{}.Known())
}
