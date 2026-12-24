package transfer

import (
	"context"
	"errors"
	"fmt"
	"sort"
	"time"

	"connectrpc.com/connect"
	"gorm.io/gorm"

	warehouseifacev1 "github.com/justmart/backend/gen/warehouse_iface/v1"
	"github.com/justmart/backend/internal/auth"
	"github.com/justmart/backend/internal/model"
	"github.com/justmart/backend/internal/service/common"
)

// RequestService implements warehouse_iface.v1.TransferRequestService: stock
// transfer REQUESTS (permintaan pindah stok). A request holds per-product lines
// and moves nothing; approval runs writeTransfer (the same path as
// CreateTransfer) with lots picked FEFO at that moment. One RPC per file.
//
// Who may do what is decided here on warehouse membership (user_warehouses),
// not in the proto (every role may call these RPCs):
//   - owner / admin (PHARMACIST): everything on every request, except cancel;
//   - create: a member of the source OR the target warehouse;
//   - approve / reject: a member of the SOURCE warehouse (whose stock leaves);
//   - cancel: the requester only, while it waits;
//   - read: requests touching a warehouse the caller is a member of.
type RequestService struct {
	db *gorm.DB
}

func NewRequestService(db *gorm.DB) *RequestService { return &RequestService{db: db} }

// Stored request statuses (transfer_requests.status).
const (
	reqRequested = "REQUESTED"
	reqApproved  = "APPROVED"
	reqRejected  = "REJECTED"
	reqCancelled = "CANCELLED"
)

func statusToProto(s string) warehouseifacev1.TransferRequestStatus {
	switch s {
	case reqRequested:
		return warehouseifacev1.TransferRequestStatus_TRANSFER_REQUEST_STATUS_REQUESTED
	case reqApproved:
		return warehouseifacev1.TransferRequestStatus_TRANSFER_REQUEST_STATUS_APPROVED
	case reqRejected:
		return warehouseifacev1.TransferRequestStatus_TRANSFER_REQUEST_STATUS_REJECTED
	case reqCancelled:
		return warehouseifacev1.TransferRequestStatus_TRANSFER_REQUEST_STATUS_CANCELLED
	}
	return warehouseifacev1.TransferRequestStatus_TRANSFER_REQUEST_STATUS_UNSPECIFIED
}

func statusFromProto(s warehouseifacev1.TransferRequestStatus) string {
	switch s {
	case warehouseifacev1.TransferRequestStatus_TRANSFER_REQUEST_STATUS_REQUESTED:
		return reqRequested
	case warehouseifacev1.TransferRequestStatus_TRANSFER_REQUEST_STATUS_APPROVED:
		return reqApproved
	case warehouseifacev1.TransferRequestStatus_TRANSFER_REQUEST_STATUS_REJECTED:
		return reqRejected
	case warehouseifacev1.TransferRequestStatus_TRANSFER_REQUEST_STATUS_CANCELLED:
		return reqCancelled
	}
	return ""
}

// access is what the caller may touch: managers everything, others the
// warehouses they are a member of.
type access struct {
	userID  string
	manager bool
	member  map[string]bool
}

func loadAccess(ctx context.Context, db *gorm.DB, caller auth.Principal) (access, error) {
	a := access{userID: caller.UserID, member: map[string]bool{}}
	if caller.Role == common.RoleOwner || caller.Role == common.RolePharmacist {
		a.manager = true
		return a, nil
	}
	var ids []string
	if err := db.WithContext(ctx).Model(&model.UserWarehouse{}).
		Where("user_id = ?", caller.UserID).Pluck("warehouse_id", &ids).Error; err != nil {
		return a, connect.NewError(connect.CodeInternal, err)
	}
	for _, id := range ids {
		a.member[id] = true
	}
	return a, nil
}

func (a access) memberIDs() []string {
	out := make([]string, 0, len(a.member))
	for id := range a.member {
		out = append(out, id)
	}
	sort.Strings(out)
	return out
}

// canSee / canRequest: a member of either side.
func (a access) canSee(from, to string) bool { return a.manager || a.member[from] || a.member[to] }

// canDecide: approve or reject, a member of the source.
func (a access) canDecide(from string) bool { return a.manager || a.member[from] }

func (a access) canApprove(r *model.TransferRequest) bool {
	return r.Status == reqRequested && a.canDecide(r.FromWarehouseID)
}

func (a access) canCancel(r *model.TransferRequest) bool {
	return r.Status == reqRequested && r.RequestedBy == a.userID
}

// visible narrows a transfer_requests query to what the caller may read.
func (a access) visible(q *gorm.DB) *gorm.DB {
	if a.manager {
		return q
	}
	ids := a.memberIDs()
	if len(ids) == 0 {
		return q.Where("1 = 0")
	}
	return q.Where("(transfer_requests.from_warehouse_id IN ? OR transfer_requests.to_warehouse_id IN ?)", ids, ids)
}

// awaiting narrows to the waiting requests this caller may decide.
func (a access) awaiting(q *gorm.DB) *gorm.DB {
	q = q.Where("transfer_requests.status = ?", reqRequested)
	if a.manager {
		return q
	}
	ids := a.memberIDs()
	if len(ids) == 0 {
		return q.Where("1 = 0")
	}
	return q.Where("transfer_requests.from_warehouse_id IN ?", ids)
}

// loadVisible reads one request the caller may see (NotFound otherwise, so a
// request outside the caller's warehouses is not even confirmed to exist).
func (s *RequestService) loadVisible(ctx context.Context, db *gorm.DB, a access, id string, lock bool) (*model.TransferRequest, error) {
	if id == "" {
		return nil, errRequestNotFound(id)
	}
	q := db.WithContext(ctx)
	if lock {
		q = common.RowLock(q)
	}
	var r model.TransferRequest
	if err := q.Where("id = ?", id).First(&r).Error; err != nil {
		if errors.Is(err, gorm.ErrRecordNotFound) {
			return nil, errRequestNotFound(id)
		}
		return nil, connect.NewError(connect.CodeInternal, err)
	}
	if !a.canSee(r.FromWarehouseID, r.ToWarehouseID) {
		return nil, errRequestNotFound(id)
	}
	return &r, nil
}

func assignRequestNo(tx *gorm.DB, now time.Time) (string, error) {
	year := now.Year()
	var counter model.TransferRequestCounter
	err := tx.Where("year = ?", year).First(&counter).Error
	if errors.Is(err, gorm.ErrRecordNotFound) {
		counter = model.TransferRequestCounter{Year: year, LastSeq: 0}
		if err := tx.Create(&counter).Error; err != nil {
			return "", err
		}
	} else if err != nil {
		return "", err
	}
	if err := tx.Model(&model.TransferRequestCounter{}).
		Where("year = ?", year).
		Update("last_seq", gorm.Expr("last_seq + 1")).Error; err != nil {
		return "", err
	}
	if err := tx.Where("year = ?", year).First(&counter).Error; err != nil {
		return "", err
	}
	return fmt.Sprintf("TRQ-%d-%04d", year, counter.LastSeq), nil
}

// lot is one in-stock, unexpired lot of a product in the source warehouse.
type lot struct {
	BatchID     string `gorm:"column:batch_id"`
	ProductID   string `gorm:"column:product_id"`
	BatchNumber string `gorm:"column:batch_number"`
	Expiry      string `gorm:"column:expiry"`
	Qty         int64  `gorm:"column:qty"`
}

// usableLots lists the lots a transfer may take from `warehouseID` for the
// products, FEFO-ordered per product: on hand there > 0 and not expired
// (expiry before today, shop-local; a lot expiring today still moves), first
// expiry first, then batch number, then id. The same rule as the transfer
// form's fefo.ts, so a request approves into the transfer the form would
// have made.
func usableLots(ctx context.Context, db *gorm.DB, warehouseID string, productIDs []string, now time.Time) ([]lot, error) {
	if len(productIDs) == 0 {
		return nil, nil
	}
	expiry := common.DayKeyExpr(db, "b.expiry_date")
	var rows []lot
	err := db.WithContext(ctx).
		Table("stock_movements AS sm").
		Select("sm.batch_id AS batch_id, b.product_id AS product_id, b.batch_number AS batch_number, "+
			expiry+" AS expiry, SUM(sm.qty) AS qty").
		Joins("JOIN batches AS b ON b.id = sm.batch_id").
		Where("sm.warehouse_id = ? AND b.product_id IN ?", warehouseID, productIDs).
		Group("sm.batch_id, b.product_id, b.batch_number, b.expiry_date").
		Having("SUM(sm.qty) > 0").
		Scan(&rows).Error
	if err != nil {
		return nil, err
	}
	// Goods set aside on a Disiapkan supplier return never move (card RT1).
	held, err := common.HeldByBatch(db.WithContext(ctx), warehouseID, nil)
	if err != nil {
		return nil, err
	}
	for i := range rows {
		rows[i].Qty -= held[rows[i].BatchID]
	}
	today := now.Format(common.DateLayout)
	out := rows[:0]
	for _, r := range rows {
		if r.Qty <= 0 || (r.Expiry != "" && r.Expiry < today) {
			continue
		}
		out = append(out, r)
	}
	sort.SliceStable(out, func(i, j int) bool {
		a, b := out[i], out[j]
		if a.ProductID != b.ProductID {
			return a.ProductID < b.ProductID
		}
		ea, eb := a.Expiry, b.Expiry
		if ea == "" {
			ea = "9999-12-31"
		}
		if eb == "" {
			eb = "9999-12-31"
		}
		if ea != eb {
			return ea < eb
		}
		if a.BatchNumber != b.BatchNumber {
			return a.BatchNumber < b.BatchNumber
		}
		return a.BatchID < b.BatchID
	})
	return out, nil
}

// allocate splits each line over its product's lots FEFO. short lists the
// products the source cannot cover.
func allocate(lines []model.TransferRequestLine, lots []lot) (picks []batchLine, short []string) {
	byProduct := map[string][]lot{}
	for _, l := range lots {
		byProduct[l.ProductID] = append(byProduct[l.ProductID], l)
	}
	for _, line := range lines {
		left := int64(line.Qty)
		for _, l := range byProduct[line.ProductID] {
			if left == 0 {
				break
			}
			take := min(left, l.Qty)
			picks = append(picks, batchLine{BatchID: l.BatchID, Qty: int32(take)})
			left -= take
		}
		if left > 0 {
			short = append(short, line.ProductID)
		}
	}
	return picks, short
}

// hydrate turns request rows into the wire shape in a fixed number of queries:
// warehouse + user names, transfer numbers, line counts and totals; withLines
// adds the lines (and, while waiting, what the source can move of each).
func (s *RequestService) hydrate(ctx context.Context, a access, rows []model.TransferRequest, withLines bool) ([]*warehouseifacev1.TransferRequest, error) {
	out := make([]*warehouseifacev1.TransferRequest, 0, len(rows))
	if len(rows) == 0 {
		return out, nil
	}
	db := s.db.WithContext(ctx)
	ids := make([]string, 0, len(rows))
	whIDs := map[string]bool{}
	userIDs := map[string]bool{}
	trIDs := []string{}
	for _, r := range rows {
		ids = append(ids, r.ID)
		whIDs[r.FromWarehouseID] = true
		whIDs[r.ToWarehouseID] = true
		userIDs[r.RequestedBy] = true
		if r.DecidedBy != nil {
			userIDs[*r.DecidedBy] = true
		}
		if r.TransferID != nil {
			trIDs = append(trIDs, *r.TransferID)
		}
	}
	keys := func(m map[string]bool) []string {
		o := make([]string, 0, len(m))
		for k := range m {
			o = append(o, k)
		}
		return o
	}

	whName := map[string]string{}
	var whs []model.Warehouse
	if err := db.Where("id IN ?", keys(whIDs)).Find(&whs).Error; err != nil {
		return nil, connect.NewError(connect.CodeInternal, err)
	}
	for _, w := range whs {
		whName[w.ID] = w.Name
	}
	userName := map[string]string{}
	var users []model.User
	if err := db.Where("id IN ?", keys(userIDs)).Find(&users).Error; err != nil {
		return nil, connect.NewError(connect.CodeInternal, err)
	}
	for _, u := range users {
		userName[u.ID] = u.Name
		if u.Name == "" {
			userName[u.ID] = u.Email
		}
	}
	trNo := map[string]string{}
	if len(trIDs) > 0 {
		var trs []model.StockTransfer
		if err := db.Where("id IN ?", trIDs).Find(&trs).Error; err != nil {
			return nil, connect.NewError(connect.CodeInternal, err)
		}
		for _, t := range trs {
			if t.TransferNo != nil {
				trNo[t.ID] = *t.TransferNo
			}
		}
	}
	type agg struct {
		RequestID string `gorm:"column:request_id"`
		N         int32  `gorm:"column:n"`
		Total     int64  `gorm:"column:total"`
	}
	var aggs []agg
	if err := db.Model(&model.TransferRequestLine{}).
		Select("request_id, COUNT(*) AS n, COALESCE(SUM(qty), 0) AS total").
		Where("request_id IN ?", ids).Group("request_id").Scan(&aggs).Error; err != nil {
		return nil, connect.NewError(connect.CodeInternal, err)
	}
	aggBy := map[string]agg{}
	for _, g := range aggs {
		aggBy[g.RequestID] = g
	}

	for i := range rows {
		r := &rows[i]
		m := &warehouseifacev1.TransferRequest{
			Id:                r.ID,
			RequestNo:         r.RequestNo,
			FromWarehouseId:   r.FromWarehouseID,
			ToWarehouseId:     r.ToWarehouseID,
			FromWarehouseName: whName[r.FromWarehouseID],
			ToWarehouseName:   whName[r.ToWarehouseID],
			Note:              r.Note,
			Status:            statusToProto(r.Status),
			RequestedBy:       r.RequestedBy,
			RequestedByName:   userName[r.RequestedBy],
			CreatedAt:         r.CreatedAt.Unix(),
			RejectReason:      r.RejectReason,
			LineCount:         aggBy[r.ID].N,
			TotalQty:          aggBy[r.ID].Total,
			CanApprove:        a.canApprove(r),
			CanCancel:         a.canCancel(r),
		}
		if r.DecidedBy != nil {
			m.DecidedBy = *r.DecidedBy
			m.DecidedByName = userName[*r.DecidedBy]
		}
		if r.DecidedAt != nil {
			m.DecidedAt = r.DecidedAt.Unix()
		}
		if r.TransferID != nil {
			m.TransferId = *r.TransferID
			m.TransferNo = trNo[*r.TransferID]
		}
		if withLines {
			lines, err := s.lines(ctx, r)
			if err != nil {
				return nil, err
			}
			m.Lines = lines
		}
		out = append(out, m)
	}
	return out, nil
}

// lines reads a request's lines with their product; while it waits each line
// also says what the source can move of it now.
func (s *RequestService) lines(ctx context.Context, r *model.TransferRequest) ([]*warehouseifacev1.TransferRequestLine, error) {
	type row struct {
		ProductID string `gorm:"column:product_id"`
		Qty       int32  `gorm:"column:qty"`
		Name      string `gorm:"column:name"`
		SKU       string `gorm:"column:sku"`
		Unit      string `gorm:"column:unit"`
	}
	var rows []row
	if err := s.db.WithContext(ctx).
		Table("transfer_request_lines AS l").
		Select("l.product_id, l.qty, p.name, p.sku, p.unit").
		Joins("JOIN products AS p ON p.id = l.product_id").
		Where("l.request_id = ?", r.ID).
		Order("l.position ASC, p.name ASC").
		Scan(&rows).Error; err != nil {
		return nil, connect.NewError(connect.CodeInternal, err)
	}
	avail := map[string]int64{}
	if r.Status == reqRequested {
		pids := make([]string, 0, len(rows))
		for _, x := range rows {
			pids = append(pids, x.ProductID)
		}
		lots, err := usableLots(ctx, s.db, r.FromWarehouseID, pids, time.Now())
		if err != nil {
			return nil, connect.NewError(connect.CodeInternal, err)
		}
		for _, l := range lots {
			avail[l.ProductID] += l.Qty
		}
	}
	out := make([]*warehouseifacev1.TransferRequestLine, 0, len(rows))
	for _, x := range rows {
		out = append(out, &warehouseifacev1.TransferRequestLine{
			ProductId:   x.ProductID,
			ProductName: x.Name,
			ProductSku:  x.SKU,
			BaseUnit:    x.Unit,
			Qty:         x.Qty,
			Available:   avail[x.ProductID],
		})
	}
	return out, nil
}

// one hydrates a single request with its lines.
func (s *RequestService) one(ctx context.Context, a access, id string) (*warehouseifacev1.TransferRequest, error) {
	var r model.TransferRequest
	if err := s.db.WithContext(ctx).Where("id = ?", id).First(&r).Error; err != nil {
		if errors.Is(err, gorm.ErrRecordNotFound) {
			return nil, errRequestNotFound(id)
		}
		return nil, connect.NewError(connect.CodeInternal, err)
	}
	out, err := s.hydrate(ctx, a, []model.TransferRequest{r}, true)
	if err != nil {
		return nil, err
	}
	return out[0], nil
}

// decide moves a waiting request to a final status, guarded on it still
// waiting (a second decision racing this one finds nothing to update).
func decide(tx *gorm.DB, id, status, userID string, extra map[string]any) error {
	now := time.Now()
	upd := map[string]any{
		"status":     status,
		"decided_by": userID,
		"decided_at": now,
		"updated_at": now,
	}
	for k, v := range extra {
		upd[k] = v
	}
	res := tx.Model(&model.TransferRequest{}).
		Where("id = ? AND status = ?", id, reqRequested).
		Updates(upd)
	if res.Error != nil {
		return connect.NewError(connect.CodeInternal, res.Error)
	}
	if res.RowsAffected != 1 {
		return errRequestNotPending(tx, id)
	}
	return nil
}
