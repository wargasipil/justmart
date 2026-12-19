package table

import (
	"context"
	"errors"
	"sort"
	"strings"
	"time"

	"connectrpc.com/connect"
	"gorm.io/gorm"

	posifacev1 "github.com/justmart/backend/gen/pos_iface/v1"
	"github.com/justmart/backend/internal/auth"
	kit "github.com/justmart/backend/internal/kitchen"
	"github.com/justmart/backend/internal/model"
	"github.com/justmart/backend/internal/service/common"
)

const (
	maxAreaName  = 40
	maxTableName = 20
	maxSeats     = 99
)

// scope is the caller and the outlet (active warehouse) it works in.
func (s *TableService) scope(ctx context.Context) (auth.Principal, string, error) {
	caller, err := auth.MustPrincipal(ctx)
	if err != nil {
		return caller, "", err
	}
	wh, err := common.ResolveWarehouse(ctx, s.db, caller)
	return caller, wh, err
}

// cleanName trims a name and checks it is there and not too long.
func cleanName(name string, max int) (string, error) {
	n := strings.Join(strings.Fields(name), " ")
	if n == "" {
		return "", common.TokenError(connect.CodeInvalidArgument, "table.name_required")
	}
	if len([]rune(n)) > max {
		return "", common.TokenError(connect.CodeInvalidArgument, "table.name_too_long")
	}
	return n, nil
}

func checkSeats(n int32) error {
	if n < 0 || n > maxSeats {
		return common.TokenError(connect.CodeInvalidArgument, "table.seats_invalid")
	}
	return nil
}

func checkGuests(n int32) error {
	if n < 0 || n > common.MaxGuests {
		return common.TokenError(connect.CodeInvalidArgument, "table.guests_invalid")
	}
	return nil
}

// nameTaken reports whether a live row of the outlet already has the name
// (any case), other than id.
func nameTaken(tx *gorm.DB, m any, wh, name, id string) (bool, error) {
	q := tx.Model(m).Where("warehouse_id = ? AND active = ? AND lower(name) = lower(?)", wh, true, name)
	if id != "" {
		q = q.Where("id <> ?", id)
	}
	var n int64
	err := q.Count(&n).Error
	return n > 0, err
}

// findArea reads a live area of the outlet.
func findArea(tx *gorm.DB, wh, id string) (*model.TableArea, error) {
	var a model.TableArea
	err := tx.Where("id = ? AND warehouse_id = ? AND active = ?", id, wh, true).First(&a).Error
	if errors.Is(err, gorm.ErrRecordNotFound) || id == "" {
		return nil, common.TokenError(connect.CodeNotFound, "table.area_not_found")
	}
	if err != nil {
		return nil, connect.NewError(connect.CodeInternal, err)
	}
	return &a, nil
}

// findTable reads a live table of the outlet, locked (FOR UPDATE on Postgres:
// two waiters tapping the same table at once serialize on it).
func findTable(tx *gorm.DB, wh, id string) (*model.DiningTable, error) {
	if id == "" {
		return nil, common.TokenError(connect.CodeNotFound, "table.not_found")
	}
	var t model.DiningTable
	err := common.RowLock(tx).Where("id = ? AND warehouse_id = ? AND active = ?", id, wh, true).First(&t).Error
	if errors.Is(err, gorm.ErrRecordNotFound) {
		return nil, common.TokenError(connect.CodeNotFound, "table.not_found")
	}
	if err != nil {
		return nil, connect.NewError(connect.CodeInternal, err)
	}
	return &t, nil
}

// openBills is a table's open bills (DRAFT sales on it), A first.
func openBills(tx *gorm.DB, tableID string) ([]model.Sale, error) {
	var out []model.Sale
	err := tx.Where("table_id = ? AND status = ?", tableID, common.SaleStatusDraft).
		Order("bill_label, created_at, id").Find(&out).Error
	if err != nil {
		return nil, connect.NewError(connect.CodeInternal, err)
	}
	return out, nil
}

// findBill reads (locked) an open bill of a table of the outlet.
func findBill(tx *gorm.DB, wh, saleID string) (*model.Sale, error) {
	var sl model.Sale
	err := common.RowLock(tx).Where("id = ?", saleID).First(&sl).Error
	if errors.Is(err, gorm.ErrRecordNotFound) || saleID == "" {
		return nil, common.TokenError(connect.CodeNotFound, "sale.not_found")
	}
	if err != nil {
		return nil, connect.NewError(connect.CodeInternal, err)
	}
	if sl.TableID == nil || common.Deref(sl.WarehouseID) != wh {
		return nil, common.TokenError(connect.CodeFailedPrecondition, "table.not_a_table_bill")
	}
	if sl.Status != common.SaleStatusDraft {
		return nil, common.TokenError(connect.CodeFailedPrecondition, "sale.not_draft")
	}
	return &sl, nil
}

// refuseIfPartPaid refuses moving lines on a bill a part of which is paid
// (Bagi rata: the parts were worked out from its total).
func refuseIfPartPaid(tx *gorm.DB, saleIDs ...string) error {
	var n int64
	if err := tx.Model(&model.SaleTender{}).Where("sale_id IN ? AND part_no > 0", saleIDs).Count(&n).Error; err != nil {
		return connect.NewError(connect.CodeInternal, err)
	}
	if n > 0 {
		return common.TokenError(connect.CodeFailedPrecondition, "sale.bill_part_paid")
	}
	return nil
}

// nextLabel is the first letter A..Z no open bill of the table carries.
func nextLabel(bills []model.Sale) string {
	used := map[string]bool{}
	for _, b := range bills {
		used[b.BillLabel] = true
	}
	for c := 'A'; c <= 'Z'; c++ {
		if !used[string(c)] {
			return string(c)
		}
	}
	return ""
}

// occ is a taken table's occupancy.
type occ struct {
	bills     int32
	guests    int32
	total     int64
	openedAt  time.Time
	waiterID  string
	items     int32
	unsent    int32
	requested bool
	ready     int32 // bills the kitchen finished, not taken out yet (R8)
}

// occupancy reads every taken table of the outlet (or only tableIDs).
func occupancy(tx *gorm.DB, wh string, tableIDs ...string) (map[string]*occ, map[string]string, error) {
	q := tx.Where("warehouse_id = ? AND status = ? AND table_id IS NOT NULL", wh, common.SaleStatusDraft)
	if len(tableIDs) > 0 {
		q = q.Where("table_id IN ?", tableIDs)
	}
	var bills []model.Sale
	if err := q.Order("created_at, id").Find(&bills).Error; err != nil {
		return nil, nil, connect.NewError(connect.CodeInternal, err)
	}
	out := map[string]*occ{}
	if len(bills) == 0 {
		return out, map[string]string{}, nil
	}
	ids := make([]string, 0, len(bills))
	for _, b := range bills {
		ids = append(ids, b.ID)
	}
	type itemSum struct {
		SaleID string `gorm:"column:sale_id"`
		Qty    int64  `gorm:"column:qty"`
		Fired  int64  `gorm:"column:fired"`
	}
	var items []itemSum
	if err := tx.Model(&model.SaleItem{}).Select("sale_id, COALESCE(SUM(qty),0) AS qty, COALESCE(SUM(fired_qty),0) AS fired").
		Where("sale_id IN ?", ids).Group("sale_id").Scan(&items).Error; err != nil {
		return nil, nil, connect.NewError(connect.CodeInternal, err)
	}
	itemsBy := map[string]itemSum{}
	for _, it := range items {
		itemsBy[it.SaleID] = it
	}
	type paidSum struct {
		SaleID string `gorm:"column:sale_id"`
		Amount int64  `gorm:"column:amount"`
	}
	var paid []paidSum
	if err := tx.Model(&model.SaleTender{}).Select("sale_id, COALESCE(SUM(amount),0) AS amount").
		Where("sale_id IN ? AND part_no > 0", ids).Group("sale_id").Scan(&paid).Error; err != nil {
		return nil, nil, connect.NewError(connect.CodeInternal, err)
	}
	paidBy := map[string]int64{}
	for _, p := range paid {
		paidBy[p.SaleID] = p.Amount
	}
	// Dapur (card R8): "Siap N" = bills whose kitchen tickets are all done
	// and not taken out yet.
	tracks, err := kit.Tracks(tx, ids)
	if err != nil {
		return nil, nil, connect.NewError(connect.CodeInternal, err)
	}
	waiters := map[string]struct{}{}
	for _, b := range bills {
		tid := common.Deref(b.TableID)
		o := out[tid]
		if o == nil {
			o = &occ{openedAt: b.CreatedAt, waiterID: common.Deref(b.WaiterUserID)}
			out[tid] = o
			if o.waiterID != "" {
				waiters[o.waiterID] = struct{}{}
			}
		}
		o.bills++
		o.guests += b.GuestCount
		o.total += b.Total - paidBy[b.ID]
		it := itemsBy[b.ID]
		o.items += int32(it.Qty)
		o.unsent += int32(it.Qty - it.Fired)
		if b.BillRequestedAt != nil {
			o.requested = true
		}
		if kit.StatusFrom(tracks[b.ID], b.ServedAt) == kit.OrderReady {
			o.ready++
		}
	}
	names := map[string]string{}
	if len(waiters) > 0 {
		wids := make([]string, 0, len(waiters))
		for id := range waiters {
			wids = append(wids, id)
		}
		type row struct {
			ID   string `gorm:"column:id"`
			Name string `gorm:"column:name"`
		}
		var rows []row
		if err := tx.Table("users").Select("id, name").Where("id IN ?", wids).Scan(&rows).Error; err != nil {
			return nil, nil, connect.NewError(connect.CodeInternal, err)
		}
		for _, r := range rows {
			names[r.ID] = r.Name
		}
	}
	return out, names, nil
}

func tableToProto(t *model.DiningTable, o *occ, names map[string]string) *posifacev1.DiningTable {
	out := &posifacev1.DiningTable{
		Id: t.ID, AreaId: t.AreaID, Name: t.Name, Seats: t.Seats, SortOrder: t.SortOrder,
	}
	if o != nil {
		out.BillCount = o.bills
		out.GuestCount = o.guests
		out.Total = o.total
		out.OpenedAt = o.openedAt.Unix()
		out.WaiterName = names[o.waiterID]
		out.ItemCount = o.items
		out.UnsentCount = o.unsent
		out.BillRequested = o.requested
		out.ReadyCount = o.ready
	}
	return out
}

// tableView reads one table with its occupancy.
func tableView(tx *gorm.DB, t *model.DiningTable) (*posifacev1.DiningTable, error) {
	o, names, err := occupancy(tx, t.WarehouseID, t.ID)
	if err != nil {
		return nil, err
	}
	return tableToProto(t, o[t.ID], names), nil
}

// billsOf is a table's open bills as the API returns them.
func (s *TableService) billsOf(ctx context.Context, tableID string) ([]*posifacev1.Sale, error) {
	bills, err := openBills(s.db.WithContext(ctx), tableID)
	if err != nil {
		return nil, err
	}
	ids := make([]string, 0, len(bills))
	for _, b := range bills {
		ids = append(ids, b.ID)
	}
	return s.sales.BillsProto(ctx, ids)
}

// tableAndBills answers a floor action: the table (with occupancy) and its
// open bills.
func (s *TableService) tableAndBills(ctx context.Context, wh, tableID string) (*posifacev1.DiningTable, []*posifacev1.Sale, error) {
	db := s.db.WithContext(ctx)
	var t model.DiningTable
	if err := db.Where("id = ? AND warehouse_id = ?", tableID, wh).First(&t).Error; err != nil {
		return nil, nil, connect.NewError(connect.CodeInternal, err)
	}
	view, err := tableView(db, &t)
	if err != nil {
		return nil, nil, err
	}
	bills, err := s.billsOf(ctx, tableID)
	return view, bills, err
}

// sortTables orders tables in their area: sort_order, then the name as a
// number when it is one ("2" before "10"), then as text.
func sortTables(ts []model.DiningTable) {
	sort.SliceStable(ts, func(i, j int) bool {
		a, b := ts[i], ts[j]
		if a.SortOrder != b.SortOrder {
			return a.SortOrder < b.SortOrder
		}
		na, oka := number(a.Name)
		nb, okb := number(b.Name)
		if oka && okb && na != nb {
			return na < nb
		}
		if oka != okb {
			return oka
		}
		return strings.ToLower(a.Name) < strings.ToLower(b.Name)
	})
}

func number(s string) (int, bool) {
	n := 0
	if s == "" {
		return 0, false
	}
	for _, r := range s {
		if r < '0' || r > '9' {
			return 0, false
		}
		n = n*10 + int(r-'0')
		if n > 1_000_000 {
			return 0, false
		}
	}
	return n, true
}
