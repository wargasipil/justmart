package sale

import (
	"context"
	"sort"
	"strings"
	"time"

	"connectrpc.com/connect"

	posifacev1 "github.com/justmart/backend/gen/pos_iface/v1"
	"github.com/justmart/backend/internal/model"
	"github.com/justmart/backend/internal/service/common"
)

// agingBuckets are the receivables aging bands, by the sale's age in days at
// as_of (days since it completed). to 0 = open-ended.
var agingBuckets = []struct{ from, to int32 }{{0, 30}, {31, 60}, {61, 90}, {91, 0}}

// GetReceivablesSummary is what is still owed on credit sales AS OF a moment
// (0 = now): a credit sale completed by then and not refunded by then, less
// its down payment and the payments received by then. It reads history, not
// settled_amount, so a past as_of (a statement's period end) gives the figure
// that stood then. Company-wide unless warehouse_id / customer_id narrow it.
// Aging is by the sale's age; overdue is what is past its due date at as_of.
func (s *SaleService) GetReceivablesSummary(
	ctx context.Context,
	req *connect.Request[posifacev1.GetReceivablesSummaryRequest],
) (*connect.Response[posifacev1.GetReceivablesSummaryResponse], error) {
	asOf := time.Now()
	if req.Msg.AsOfUnix > 0 {
		asOf = time.Unix(req.Msg.AsOfUnix, 0)
	}
	asOfDay := localToday(asOf)
	db := s.db.WithContext(ctx)

	q := db.Model(&model.Sale{}).
		Select("id, customer_id, total, down_payment, due_date, completed_at").
		Where("is_credit AND status IN ?", []string{saleStatusCompleted, saleStatusRefunded}).
		Where("completed_at <= ?", asOf).
		Where("(refunded_at IS NULL OR refunded_at > ?)", asOf)
	if w := strings.TrimSpace(req.Msg.WarehouseId); w != "" {
		q = q.Where("warehouse_id = ?", w)
	}
	if c := strings.TrimSpace(req.Msg.CustomerId); c != "" {
		q = q.Where("customer_id = ?", c)
	}
	var sales []model.Sale
	if err := q.Order("completed_at").Order("id").Find(&sales).Error; err != nil {
		return nil, connect.NewError(connect.CodeInternal, err)
	}

	paid := map[string]int64{}
	if len(sales) > 0 {
		ids := make([]string, len(sales))
		for i := range sales {
			ids[i] = sales[i].ID
		}
		type row struct {
			SaleID string
			Total  int64
		}
		var rows []row
		// Chunked: SQLite caps bound parameters.
		for start := 0; start < len(ids); start += 500 {
			end := start + 500
			if end > len(ids) {
				end = len(ids)
			}
			var part []row
			if err := db.Model(&model.SalePayment{}).Select("sale_id, SUM(amount) AS total").
				Where("sale_id IN ? AND paid_at <= ?", ids[start:end], asOf).
				Group("sale_id").Scan(&part).Error; err != nil {
				return nil, connect.NewError(connect.CodeInternal, err)
			}
			rows = append(rows, part...)
		}
		for _, r := range rows {
			paid[r.SaleID] = r.Total
		}
	}

	resp := &posifacev1.GetReceivablesSummaryResponse{}
	for _, b := range agingBuckets {
		resp.Aging = append(resp.Aging, &posifacev1.ReceivablesAgingBucket{FromDays: b.from, ToDays: b.to})
	}
	byCustomer := map[string]*posifacev1.ReceivableCustomer{}
	asOfDate, _ := time.ParseInLocation(dueDateLayout, asOfDay, time.Local)
	for i := range sales {
		sl := &sales[i]
		owed := sl.Total - sl.DownPayment - paid[sl.ID]
		if owed <= 0 {
			continue
		}
		resp.Outstanding += owed
		resp.SaleCount++
		overdue := sl.DueDate != "" && sl.DueDate < asOfDay
		if overdue {
			resp.Overdue += owed
		}
		var age int32
		if sl.CompletedAt != nil {
			c := sl.CompletedAt.In(time.Local)
			soldDay := time.Date(c.Year(), c.Month(), c.Day(), 0, 0, 0, 0, time.Local)
			age = int32(asOfDate.Sub(soldDay).Hours()/24 + 0.5)
		}
		for _, b := range resp.Aging {
			if age >= b.FromDays && (b.ToDays == 0 || age <= b.ToDays) {
				b.Amount += owed
				b.SaleCount++
				break
			}
		}
		cid := common.Deref(sl.CustomerID)
		c := byCustomer[cid]
		if c == nil {
			c = &posifacev1.ReceivableCustomer{CustomerId: cid}
			byCustomer[cid] = c
		}
		c.Outstanding += owed
		c.SaleCount++
		if overdue {
			c.Overdue += owed
		}
		if sl.DueDate != "" && (c.OldestDueDate == "" || sl.DueDate < c.OldestDueDate) {
			c.OldestDueDate = sl.DueDate
		}
	}

	customers := make([]*posifacev1.ReceivableCustomer, 0, len(byCustomer))
	ids := make([]string, 0, len(byCustomer))
	for id, c := range byCustomer {
		customers = append(customers, c)
		if id != "" {
			ids = append(ids, id)
		}
	}
	if len(ids) > 0 {
		var rows []model.Customer
		if err := db.Select("id, name").Where("id IN ?", ids).Find(&rows).Error; err != nil {
			return nil, connect.NewError(connect.CodeInternal, err)
		}
		for _, r := range rows {
			byCustomer[r.ID].CustomerName = r.Name
		}
	}
	sort.Slice(customers, func(i, j int) bool {
		a, b := customers[i], customers[j]
		if a.Outstanding != b.Outstanding {
			return a.Outstanding > b.Outstanding
		}
		if a.CustomerName != b.CustomerName {
			return a.CustomerName < b.CustomerName
		}
		return a.CustomerId < b.CustomerId
	})
	resp.TotalCustomers = int32(len(customers))
	limit, offset := common.NormPage(req.Msg.Limit, req.Msg.Offset)
	if offset < len(customers) {
		end := offset + limit
		if end > len(customers) {
			end = len(customers)
		}
		resp.Customers = customers[offset:end]
	}
	return connect.NewResponse(resp), nil
}
