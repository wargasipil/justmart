package recipe

import (
	"context"
	errorifacev1 "github.com/justmart/backend/gen/error_iface/v1"
	"github.com/justmart/backend/internal/errs"
	"strings"
	"time"

	"connectrpc.com/connect"

	inventoryifacev1 "github.com/justmart/backend/gen/inventory_iface/v1"
	"github.com/justmart/backend/internal/service/common"
)

// SetSellWindow sets the days (bitmask, bit 0 = Monday; 0 or all seven =
// every day) and shop-local hours ("HH:MM", "" = open) an item is sold.
func (s *RecipeService) SetSellWindow(
	ctx context.Context,
	req *connect.Request[inventoryifacev1.SetSellWindowRequest],
) (*connect.Response[inventoryifacev1.SetSellWindowResponse], error) {
	m := req.Msg
	if m.SellDays < 0 || m.SellDays > common.AllSellDays {
		return nil, errs.Invalid(TokenSellDaysInvalid, &errorifacev1.InvalidFieldErr{Field: "sell_days", Rule: "format"})
	}
	from, until := strings.TrimSpace(m.SellFrom), strings.TrimSpace(m.SellUntil)
	f, ok1 := common.ParseClock(from)
	u, ok2 := common.ParseClock(until)
	if !ok1 || !ok2 || (f >= 0 && f == u) {
		return nil, errSellTime(from, until)
	}
	days := m.SellDays
	if days == common.AllSellDays {
		days = 0
	}
	db := s.db.WithContext(ctx)
	p, err := loadItem(db, m.ProductId)
	if err != nil {
		return nil, err
	}
	if err := db.Model(p).Updates(map[string]any{"sell_days": days, "sell_from": from, "sell_until": until}).Error; err != nil {
		return nil, connect.NewError(connect.CodeInternal, err)
	}
	p.SellDays, p.SellFrom, p.SellUntil = days, from, until
	return connect.NewResponse(&inventoryifacev1.SetSellWindowResponse{Availability: availabilityOf(p, time.Now())}), nil
}
