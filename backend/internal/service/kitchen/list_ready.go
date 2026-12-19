package kitchen

import (
	"context"
	"sort"
	"time"

	"connectrpc.com/connect"
	"gorm.io/gorm"

	posifacev1 "github.com/justmart/backend/gen/pos_iface/v1"
	kit "github.com/justmart/backend/internal/kitchen"
	"github.com/justmart/backend/internal/model"
	"github.com/justmart/backend/internal/service/common"
	"github.com/justmart/backend/internal/service/sale"
)

// readyWindow: an order the kitchen finished longer ago than this that
// nobody marked Diantar is no longer called out.
const readyWindow = 12 * time.Hour

// ListReady lists the outlet's orders the kitchen finished and nobody took
// out yet ("Siap"), oldest ready first: open bills and paid counter orders
// alike (Bayar dulu pays before the kitchen cooks). The Pelayan's bell, the
// Meja cards and the Kasir's call list.
func (s *KitchenService) ListReady(
	ctx context.Context,
	req *connect.Request[posifacev1.ListReadyRequest],
) (*connect.Response[posifacev1.ListReadyResponse], error) {
	_, wh, err := s.scope(ctx)
	if err != nil {
		return nil, err
	}
	db := s.db.WithContext(ctx)
	orders, err := readyOrders(db, wh)
	if err != nil {
		return nil, err
	}
	return connect.NewResponse(&posifacev1.ListReadyResponse{Orders: orders}), nil
}

// readyOrders is ListReady's read (TableService's GetFloor counts it too).
func readyOrders(db *gorm.DB, wh string) ([]*posifacev1.ReadyOrder, error) {
	out := []*posifacev1.ReadyOrder{}
	var ids []string
	if err := db.Model(&model.KitchenTicket{}).Distinct("sale_id").
		Where("warehouse_id = ? AND kind = ? AND on_screen = ? AND status = ? AND done_at >= ?",
			wh, kit.KindOrder, true, kit.StatusDone, time.Now().Add(-readyWindow)).
		Pluck("sale_id", &ids).Error; err != nil {
		return nil, internal(err)
	}
	if len(ids) == 0 {
		return out, nil
	}
	var sales []model.Sale
	if err := db.Where("id IN ? AND status IN ?", ids, []string{common.SaleStatusDraft, common.SaleStatusCompleted}).Find(&sales).Error; err != nil {
		return nil, internal(err)
	}
	tracks, err := kit.Tracks(db, ids)
	if err != nil {
		return nil, internal(err)
	}
	tableIDs := map[string]bool{}
	waiterIDs := map[string]bool{}
	for _, sl := range sales {
		tableIDs[common.Deref(sl.TableID)] = true
		waiterIDs[common.Deref(sl.WaiterUserID)] = true
	}
	tables, err := namesOf(db, "dining_tables", tableIDs)
	if err != nil {
		return nil, err
	}
	waiters, err := namesOf(db, "users", waiterIDs)
	if err != nil {
		return nil, err
	}
	for _, sl := range sales {
		tr := tracks[sl.ID]
		if kit.StatusFrom(tr, sl.ServedAt) != kit.OrderReady {
			continue
		}
		tname := tables[common.Deref(sl.TableID)]
		if t, err := sale.TableTitle(db, &sl); err == nil && t != "" {
			tname = t
		}
		out = append(out, &posifacev1.ReadyOrder{
			SaleId: sl.ID, TableId: common.Deref(sl.TableID), TableName: tname, QueueNo: sl.QueueNo,
			OrderName: sl.OrderName, OrderType: sale.OrderTypeToProto(sl.OrderType), ReadyAt: tr.LastDone.Unix(),
			WaiterUserId: common.Deref(sl.WaiterUserID), WaiterName: waiters[common.Deref(sl.WaiterUserID)],
			Paid: sl.Status == common.SaleStatusCompleted,
		})
	}
	sort.SliceStable(out, func(i, j int) bool { return out[i].ReadyAt < out[j].ReadyAt })
	return out, nil
}

// namesOf reads id -> name of a table's rows.
func namesOf(db *gorm.DB, table string, ids map[string]bool) (map[string]string, error) {
	out := map[string]string{}
	list := make([]string, 0, len(ids))
	for id := range ids {
		if id != "" {
			list = append(list, id)
		}
	}
	if len(list) == 0 {
		return out, nil
	}
	type row struct {
		ID   string `gorm:"column:id"`
		Name string `gorm:"column:name"`
	}
	var rows []row
	if err := db.Table(table).Select("id, name").Where("id IN ?", list).Scan(&rows).Error; err != nil {
		return nil, internal(err)
	}
	for _, r := range rows {
		out[r.ID] = r.Name
	}
	return out, nil
}
