package shift

import (
	"context"
	"encoding/json"
	"errors"
	"sort"
	"strings"
	"time"

	"connectrpc.com/connect"
	"gorm.io/gorm"
	"gorm.io/gorm/clause"

	posifacev1 "github.com/justmart/backend/gen/pos_iface/v1"
	"github.com/justmart/backend/internal/auth"
	"github.com/justmart/backend/internal/model"
	"github.com/justmart/backend/internal/service/common"
)

const (
	directionIn  = "IN"
	directionOut = "OUT"
	paymentSplit = "SPLIT"

	// The name of the drawer every warehouse gets when it has none.
	defaultDrawerName = "Laci 1"
)

// Takings methods on the report.
const (
	takingCash    = "CASH"
	takingNonCash = "NON_CASH"
	takingQRIS    = "QRIS"
	takingCard    = "CARD"
	takingCredit  = "CREDIT"
)

func isManager(role string) bool {
	return role == "OWNER" || role == "PHARMACIST"
}

// callerWarehouse is the caller's active warehouse.
func (s *ShiftService) callerWarehouse(ctx context.Context) (auth.Principal, string, error) {
	caller, err := auth.MustPrincipal(ctx)
	if err != nil {
		return auth.Principal{}, "", err
	}
	wh, err := common.ResolveWarehouse(ctx, s.db, caller)
	return caller, wh, err
}

// ensureDefaultDrawer gives a warehouse with no drawer at all its "Laci 1",
// so a till always has a drawer to open. Idempotent under concurrency (the
// unique name index; ON CONFLICT DO NOTHING).
func ensureDefaultDrawer(tx *gorm.DB, warehouseID string) error {
	var n int64
	if err := tx.Model(&model.CashDrawer{}).Where("warehouse_id = ?", warehouseID).Count(&n).Error; err != nil {
		return err
	}
	if n > 0 {
		return nil
	}
	now := time.Now()
	return tx.Clauses(clause.OnConflict{DoNothing: true}).Create(&model.CashDrawer{
		WarehouseID: warehouseID, Name: defaultDrawerName, Active: true, CreatedAt: now, UpdatedAt: now,
	}).Error
}

// loadDrawer reads a drawer of the warehouse (shift.drawer_not_found otherwise).
func loadDrawer(tx *gorm.DB, id, warehouseID string) (*model.CashDrawer, error) {
	var d model.CashDrawer
	err := tx.Where("id = ?", id).First(&d).Error
	if errors.Is(err, gorm.ErrRecordNotFound) || (err == nil && warehouseID != "" && d.WarehouseID != warehouseID) {
		return nil, common.TokenError(connect.CodeNotFound, "shift.drawer_not_found")
	}
	if err != nil {
		return nil, connect.NewError(connect.CodeInternal, err)
	}
	return &d, nil
}

// loadShift reads a shift; lock = FOR UPDATE (Postgres).
func loadShift(tx *gorm.DB, id string, lock bool) (*model.CashShift, error) {
	q := tx
	if lock {
		q = common.RowLock(tx)
	}
	var sh model.CashShift
	err := q.Where("id = ?", id).First(&sh).Error
	if errors.Is(err, gorm.ErrRecordNotFound) {
		return nil, common.TokenError(connect.CodeNotFound, "shift.not_found")
	}
	if err != nil {
		return nil, connect.NewError(connect.CodeInternal, err)
	}
	return &sh, nil
}

// mayRead: managers read every warehouse's shifts, the till roles their
// active warehouse's.
func mayRead(caller auth.Principal, warehouseID string, sh *model.CashShift) bool {
	return isManager(caller.Role) || sh.WarehouseID == warehouseID
}

func cleanName(s string) (string, error) {
	s = strings.TrimSpace(s)
	if s == "" {
		return "", common.TokenError(connect.CodeInvalidArgument, "shift.drawer_name_required")
	}
	if len([]rune(s)) > maxDrawerName {
		return "", common.TokenError(connect.CodeInvalidArgument, "shift.drawer_name_too_long")
	}
	return s, nil
}

func cleanNote(s string) (string, error) {
	s = strings.TrimSpace(s)
	if len([]rune(s)) > maxNote {
		return "", common.TokenError(connect.CodeInvalidArgument, "shift.note_too_long")
	}
	return s, nil
}

// ---- the shift's sums ----

// sums is everything the report adds up for one shift.
type sums struct {
	cashSales      int64 // cash the drawer took: sales + credit payments in cash
	cashIn         int64
	cashOut        int64
	cashRefunds    int64
	refundCount    int32
	saleCount      int32
	takings        map[string]int64
	itemsSold      int64
	discounts      int64
	serviceCharges int64
	moves          []model.CashShiftMove
}

// expected is the cash that should be in the drawer.
func (s *sums) expected(opening int64) int64 {
	return opening + s.cashSales + s.cashIn - s.cashOut - s.cashRefunds
}

type saleRow struct {
	ID            string
	PaymentSource *string
	IsCredit      bool
	Total         int64
	DownPayment   int64
	CartDiscount  int64
	ServiceCharge int64
	Status        string
	ShiftID       *string
	RefundShiftID *string
}

// shiftSums adds up a shift from its own records: the sales its drawer took
// (sales.shift_id), the refunds it paid back (sales.refund_shift_id), the
// credit payments it took (sale_payments.shift_id) and its moves.
func shiftSums(tx *gorm.DB, shiftID string) (*sums, error) {
	out := &sums{takings: map[string]int64{}}
	var sales []saleRow
	if err := tx.Model(&model.Sale{}).
		Select("id, payment_source, is_credit, total, down_payment, cart_discount, service_charge, status, shift_id, refund_shift_id").
		Where("shift_id = ? OR refund_shift_id = ?", shiftID, shiftID).Order("id").Scan(&sales).Error; err != nil {
		return nil, err
	}
	ids := make([]string, 0, len(sales))
	for _, r := range sales {
		ids = append(ids, r.ID)
	}
	tenders := map[string][]model.SaleTender{}
	paysBySale := map[string][]model.SalePayment{}
	if len(ids) > 0 {
		var ts []model.SaleTender
		if err := tx.Where("sale_id IN ?", ids).Find(&ts).Error; err != nil {
			return nil, err
		}
		for _, t := range ts {
			tenders[t.SaleID] = append(tenders[t.SaleID], t)
		}
		var ps []model.SalePayment
		if err := tx.Where("sale_id IN ?", ids).Find(&ps).Error; err != nil {
			return nil, err
		}
		for _, p := range ps {
			paysBySale[p.SaleID] = append(paysBySale[p.SaleID], p)
		}
	}
	var soldIDs []string
	for _, r := range sales {
		src := common.Deref(r.PaymentSource)
		if common.Deref(r.ShiftID) == shiftID {
			soldIDs = append(soldIDs, r.ID)
			out.saleCount++
			out.discounts += r.CartDiscount
			out.serviceCharges += r.ServiceCharge
			taken := r.Total
			if r.IsCredit {
				taken = r.DownPayment
				out.takings[takingCredit] += r.Total - r.DownPayment
			}
			switch src {
			case common.PaymentCash:
				out.takings[takingCash] += taken
				out.cashSales += taken
			case common.PaymentNonCash:
				out.takings[takingNonCash] += taken
			case paymentSplit:
				for _, t := range tenders[r.ID] {
					out.takings[t.Method] += t.Amount
					if t.Method == takingCash {
						out.cashSales += t.Amount
					}
				}
			}
		}
		if common.Deref(r.RefundShiftID) == shiftID && r.Status == common.SaleStatusRefunded {
			cash := refundedCash(r, tenders[r.ID], paysBySale[r.ID])
			out.cashRefunds += cash
			if cash > 0 {
				out.refundCount++
			}
		}
	}
	// Credit payments the drawer took (any sale, any shift's sale).
	var pays []model.SalePayment
	if err := tx.Where("shift_id = ?", shiftID).Find(&pays).Error; err != nil {
		return nil, err
	}
	for _, p := range pays {
		if p.PaymentSource == common.PaymentCash {
			out.cashSales += p.Amount
			out.takings[takingCash] += p.Amount
		} else {
			out.takings[takingNonCash] += p.Amount
		}
	}
	if len(soldIDs) > 0 {
		var agg struct {
			Qty      int64
			Discount int64
		}
		if err := tx.Model(&model.SaleItem{}).Select("COALESCE(SUM(qty), 0) AS qty, COALESCE(SUM(line_discount), 0) AS discount").
			Where("sale_id IN ?", soldIDs).Scan(&agg).Error; err != nil {
			return nil, err
		}
		out.itemsSold = agg.Qty
		out.discounts += agg.Discount
	}
	if err := tx.Where("shift_id = ?", shiftID).Order("created_at, id").Find(&out.moves).Error; err != nil {
		return nil, err
	}
	for _, m := range out.moves {
		if m.Direction == directionIn {
			out.cashIn += m.Amount
		} else {
			out.cashOut += m.Amount
		}
	}
	return out, nil
}

// refundedCash is the cash a refund paid back out of the drawer, mirroring
// what Keuangan books (sale.enqueueSaleRefunded): the total of a cash sale,
// a credit sale's cash down payment plus its cash payments, a split bill's
// cash tender.
func refundedCash(r saleRow, tenders []model.SaleTender, pays []model.SalePayment) int64 {
	var cash int64
	switch common.Deref(r.PaymentSource) {
	case common.PaymentCash:
		if r.IsCredit {
			cash = r.DownPayment
		} else {
			cash = r.Total
		}
	case paymentSplit:
		for _, t := range tenders {
			if t.Method == takingCash {
				cash += t.Amount
			}
		}
	}
	if r.IsCredit {
		for _, p := range pays {
			if p.PaymentSource == common.PaymentCash {
				cash += p.Amount
			}
		}
	}
	return cash
}

// ---- count ----

// countLines validates a close's count and returns its total and the JSON
// stored on the shift. Denominations must be positive and distinct, counts
// non-negative; zero lines are dropped.
func countLines(lines []*posifacev1.CashCountLine, coins int64) (int64, string, error) {
	if coins < 0 || coins > maxCash {
		return 0, "", common.TokenError(connect.CodeInvalidArgument, "shift.count_invalid")
	}
	type line struct {
		Denomination int64 `json:"denomination"`
		Count        int32 `json:"count"`
	}
	seen := map[int64]bool{}
	var kept []line
	total := coins
	for _, l := range lines {
		if l.GetDenomination() <= 0 || l.GetCount() < 0 || l.GetCount() > 100_000 || seen[l.GetDenomination()] {
			return 0, "", common.TokenError(connect.CodeInvalidArgument, "shift.count_invalid")
		}
		seen[l.GetDenomination()] = true
		if l.GetCount() == 0 {
			continue
		}
		total += l.GetDenomination() * int64(l.GetCount())
		kept = append(kept, line{l.GetDenomination(), l.GetCount()})
	}
	if total > maxCash {
		return 0, "", common.TokenError(connect.CodeInvalidArgument, "shift.count_invalid")
	}
	sort.Slice(kept, func(i, j int) bool { return kept[i].Denomination > kept[j].Denomination })
	if len(kept) == 0 {
		return total, "", nil
	}
	b, err := json.Marshal(kept)
	if err != nil {
		return 0, "", err
	}
	return total, string(b), nil
}

func parseCount(s string) []*posifacev1.CashCountLine {
	if s == "" {
		return nil
	}
	var raw []struct {
		Denomination int64 `json:"denomination"`
		Count        int32 `json:"count"`
	}
	if json.Unmarshal([]byte(s), &raw) != nil {
		return nil
	}
	out := make([]*posifacev1.CashCountLine, 0, len(raw))
	for _, r := range raw {
		out = append(out, &posifacev1.CashCountLine{Denomination: r.Denomination, Count: r.Count})
	}
	return out
}

// ---- to the wire ----

// names resolves user ids to display names (name, else email).
func names(tx *gorm.DB, ids ...string) (map[string]string, error) {
	var keep []string
	for _, id := range ids {
		if id != "" {
			keep = append(keep, id)
		}
	}
	out := map[string]string{}
	if len(keep) == 0 {
		return out, nil
	}
	var users []model.User
	if err := tx.Select("id, name, email").Where("id IN ?", keep).Find(&users).Error; err != nil {
		return nil, err
	}
	for _, u := range users {
		n := strings.TrimSpace(u.Name)
		if n == "" {
			n = u.Email
		}
		out[u.ID] = n
	}
	return out, nil
}

var takingOrder = []string{takingCash, takingNonCash, takingQRIS, takingCard, takingCredit}

// toProto builds a shift's wire form. full = with its sums (a live expected
// for an open shift, the takings, moves); otherwise only the stored figures.
func toProto(tx *gorm.DB, sh *model.CashShift, full bool) (*posifacev1.Shift, error) {
	out, err := baseProto(tx, []model.CashShift{*sh})
	if err != nil {
		return nil, err
	}
	p := out[0]
	if !full {
		return p, nil
	}
	sm, err := shiftSums(tx, sh.ID)
	if err != nil {
		return nil, connect.NewError(connect.CodeInternal, err)
	}
	fillSums(p, sh, sm)
	userIDs := make([]string, 0, len(sm.moves))
	for _, m := range sm.moves {
		userIDs = append(userIDs, m.UserID)
	}
	who, err := names(tx, userIDs...)
	if err != nil {
		return nil, connect.NewError(connect.CodeInternal, err)
	}
	for _, m := range sm.moves {
		dir := posifacev1.CashMoveDirection_CASH_MOVE_DIRECTION_OUT
		if m.Direction == directionIn {
			dir = posifacev1.CashMoveDirection_CASH_MOVE_DIRECTION_IN
		}
		p.Moves = append(p.Moves, &posifacev1.CashMove{
			Id: m.ID, Direction: dir, Amount: m.Amount, Note: m.Note,
			UserId: m.UserID, UserName: who[m.UserID], CreatedAt: m.CreatedAt.Unix(),
		})
	}
	return p, nil
}

func fillSums(p *posifacev1.Shift, sh *model.CashShift, sm *sums) {
	p.CashSales = sm.cashSales
	p.CashIn = sm.cashIn
	p.CashOut = sm.cashOut
	p.CashRefunds = sm.cashRefunds
	p.RefundCount = sm.refundCount
	p.SaleCount = sm.saleCount
	p.ItemsSold = sm.itemsSold
	p.Discounts = sm.discounts
	p.ServiceCharges = sm.serviceCharges
	for _, m := range takingOrder {
		if v := sm.takings[m]; v != 0 {
			p.Takings = append(p.Takings, &posifacev1.ShiftTaking{Method: m, Amount: v})
		}
	}
	if sh.Status == common.ShiftStatusOpen {
		p.ExpectedCash = sm.expected(sh.OpeningCash)
	}
}

// baseProto converts shifts with their stored figures, names and drawer
// names resolved in batches (no N+1).
func baseProto(tx *gorm.DB, shifts []model.CashShift) ([]*posifacev1.Shift, error) {
	var userIDs, drawerIDs, whIDs []string
	for _, sh := range shifts {
		userIDs = append(userIDs, sh.OpenedBy, common.Deref(sh.ClosedBy))
		drawerIDs = append(drawerIDs, sh.DrawerID)
		whIDs = append(whIDs, sh.WarehouseID)
	}
	who, err := names(tx, userIDs...)
	if err != nil {
		return nil, connect.NewError(connect.CodeInternal, err)
	}
	drawerName := map[string]string{}
	whName := map[string]string{}
	if len(shifts) > 0 {
		var ds []model.CashDrawer
		if err := tx.Select("id, name").Where("id IN ?", drawerIDs).Find(&ds).Error; err != nil {
			return nil, connect.NewError(connect.CodeInternal, err)
		}
		for _, d := range ds {
			drawerName[d.ID] = d.Name
		}
		var ws []model.Warehouse
		if err := tx.Select("id, name").Where("id IN ?", whIDs).Find(&ws).Error; err != nil {
			return nil, connect.NewError(connect.CodeInternal, err)
		}
		for _, w := range ws {
			whName[w.ID] = w.Name
		}
	}
	out := make([]*posifacev1.Shift, 0, len(shifts))
	for _, sh := range shifts {
		p := &posifacev1.Shift{
			Id: sh.ID, WarehouseId: sh.WarehouseID, WarehouseName: whName[sh.WarehouseID],
			DrawerId: sh.DrawerID, DrawerName: drawerName[sh.DrawerID],
			Status:     posifacev1.ShiftStatus_SHIFT_STATUS_OPEN,
			OpenedById: sh.OpenedBy, OpenedByName: who[sh.OpenedBy], OpenedAt: sh.OpenedAt.Unix(),
			OpeningCash: sh.OpeningCash,
		}
		if sh.Status == common.ShiftStatusClosed {
			p.Status = posifacev1.ShiftStatus_SHIFT_STATUS_CLOSED
			p.ClosedById = common.Deref(sh.ClosedBy)
			p.ClosedByName = who[p.ClosedById]
			if sh.ClosedAt != nil {
				p.ClosedAt = sh.ClosedAt.Unix()
			}
			p.ExpectedCash = sh.ExpectedCash
			p.CountedCash = sh.CountedCash
			p.Difference = sh.Difference
			p.Count = parseCount(sh.CashCount)
			p.Coins = sh.Coins
			p.CloseNote = sh.CloseNote
		}
		out = append(out, p)
	}
	return out, nil
}

// drawersToProto converts drawers with their open shift (if any).
func drawersToProto(tx *gorm.DB, ds []model.CashDrawer) ([]*posifacev1.CashDrawer, error) {
	ids := make([]string, 0, len(ds))
	for _, d := range ds {
		ids = append(ids, d.ID)
	}
	open := map[string]model.CashShift{}
	if len(ids) > 0 {
		var shifts []model.CashShift
		if err := tx.Where("drawer_id IN ? AND status = ?", ids, common.ShiftStatusOpen).Find(&shifts).Error; err != nil {
			return nil, connect.NewError(connect.CodeInternal, err)
		}
		for _, sh := range shifts {
			open[sh.DrawerID] = sh
		}
	}
	var openers []string
	for _, sh := range open {
		openers = append(openers, sh.OpenedBy)
	}
	who, err := names(tx, openers...)
	if err != nil {
		return nil, connect.NewError(connect.CodeInternal, err)
	}
	out := make([]*posifacev1.CashDrawer, 0, len(ds))
	for _, d := range ds {
		p := &posifacev1.CashDrawer{Id: d.ID, WarehouseId: d.WarehouseID, Name: d.Name, Active: d.Active}
		if sh, ok := open[d.ID]; ok {
			p.OpenShiftId = sh.ID
			p.OpenByName = who[sh.OpenedBy]
		}
		out = append(out, p)
	}
	return out, nil
}
