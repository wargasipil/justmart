package prescription

import (
	"context"
	"strings"
	"time"

	"connectrpc.com/connect"
	"gorm.io/gorm"

	prescriptionifacev1 "github.com/justmart/backend/gen/prescription_iface/v1"
	"github.com/justmart/backend/internal/model"
	"github.com/justmart/backend/internal/service/common"
)

// The computed status in SQL, so a status filter pages and counts right
// (it used to filter the fetched page only, and total counted every row).
// They mirror computeRxStatus: VOIDED is stored; DISPENSED = every line given
// (and at least one line); EXPIRED = past expires_at (see expiryCutoff);
// ACTIVE = the rest.
const (
	rxHasItems     = "EXISTS (SELECT 1 FROM prescription_items pi WHERE pi.prescription_id = prescriptions.id)"
	rxHasOwedItems = "EXISTS (SELECT 1 FROM prescription_items pi WHERE pi.prescription_id = prescriptions.id AND pi.dispensed_qty < pi.prescribed_qty)"
)

var rxDispensed = "(" + rxHasItems + " AND NOT " + rxHasOwedItems + ")"

// expiryCutoff is the first expires_at date that is still valid at `now`:
// computeRxStatus calls a prescription expired once now is past the day after
// expires_at (dates are UTC midnights), i.e. expires_at < cutoff. Compared as
// a YYYY-MM-DD string, which orders the same as a Postgres DATE and as
// SQLite's stored "YYYY-MM-DD 00:00:00..." text.
func expiryCutoff(now time.Time) string {
	return now.Add(-24 * time.Hour).UTC().AddDate(0, 0, 1).Format(common.DateLayout)
}

// applyRxStatus narrows q to one computed status ("" = every status).
func applyRxStatus(q *gorm.DB, status string, now time.Time) *gorm.DB {
	cutoff := expiryCutoff(now)
	switch status {
	case rxStatusVoided:
		return q.Where("prescriptions.status = ?", rxStatusVoided)
	case rxStatusDispensed:
		return q.Where("prescriptions.status <> ? AND "+rxDispensed, rxStatusVoided)
	case rxStatusExpired:
		return q.Where("prescriptions.status <> ? AND NOT "+rxDispensed+" AND prescriptions.expires_at < ?", rxStatusVoided, cutoff)
	case rxStatusActive:
		return q.Where("prescriptions.status <> ? AND NOT "+rxDispensed+" AND prescriptions.expires_at >= ?", rxStatusVoided, cutoff)
	}
	return q
}

func (s *PrescriptionService) ListPrescriptions(
	ctx context.Context,
	req *connect.Request[prescriptionifacev1.ListPrescriptionsRequest],
) (*connect.Response[prescriptionifacev1.ListPrescriptionsResponse], error) {
	limit, offset := common.NormPage(req.Msg.Limit, req.Msg.Offset)
	now := time.Now()
	status := strings.TrimSpace(strings.ToUpper(req.Msg.Status))
	query := strings.TrimSpace(req.Msg.Query)
	like := common.LikeOp(s.db)
	applyFilters := func(q *gorm.DB) *gorm.DB {
		if req.Msg.CustomerId != "" {
			q = q.Where("prescriptions.customer_id = ?", req.Msg.CustomerId)
		}
		if query != "" {
			pat := "%" + query + "%"
			q = q.Where(
				"(prescriptions.rx_no "+like+" ? OR prescriptions.issuer_name "+like+" ? OR prescriptions.customer_id IN (SELECT c.id FROM customers c WHERE c.name "+like+" ?))",
				pat, pat, pat,
			)
		}
		return applyRxStatus(q, status, now)
	}

	var total int64
	if err := applyFilters(s.db.WithContext(ctx).Model(&model.Prescription{})).Count(&total).Error; err != nil {
		return nil, connect.NewError(connect.CodeInternal, err)
	}

	var rows []model.Prescription
	if err := applyFilters(s.db.WithContext(ctx).Preload("Items")).
		Order("prescriptions.created_at DESC, prescriptions.id DESC").Offset(offset).Limit(limit).Find(&rows).Error; err != nil {
		return nil, connect.NewError(connect.CodeInternal, err)
	}

	out := make([]*prescriptionifacev1.Prescription, 0, len(rows))
	for i := range rows {
		out = append(out, rxToProto(&rows[i], computeRxStatus(&rows[i], now)))
	}
	s.fillCustomerNames(ctx, out)
	return connect.NewResponse(&prescriptionifacev1.ListPrescriptionsResponse{
		Prescriptions: out,
		Total:         int32(total),
	}), nil
}
