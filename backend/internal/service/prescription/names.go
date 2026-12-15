package prescription

import (
	"context"

	prescriptionifacev1 "github.com/justmart/backend/gen/prescription_iface/v1"
	"github.com/justmart/backend/internal/model"
)

// fillCustomerNames sets each prescription's denormalized patient name with
// one batched read (lists show the patient; no N+1). A missing customer
// leaves the name empty.
func (s *PrescriptionService) fillCustomerNames(ctx context.Context, rxs []*prescriptionifacev1.Prescription) {
	ids := make([]string, 0, len(rxs))
	seen := map[string]bool{}
	for _, rx := range rxs {
		if rx.CustomerId != "" && !seen[rx.CustomerId] {
			seen[rx.CustomerId] = true
			ids = append(ids, rx.CustomerId)
		}
	}
	if len(ids) == 0 {
		return
	}
	var rows []model.Customer
	if err := s.db.WithContext(ctx).Select("id", "name").Where("id IN ?", ids).Find(&rows).Error; err != nil {
		return
	}
	names := make(map[string]string, len(rows))
	for _, c := range rows {
		names[c.ID] = c.Name
	}
	for _, rx := range rxs {
		rx.CustomerName = names[rx.CustomerId]
	}
}

// named is fillCustomerNames for one prescription (Get / Create / Update / Void).
func (s *PrescriptionService) named(ctx context.Context, rx *prescriptionifacev1.Prescription) *prescriptionifacev1.Prescription {
	s.fillCustomerNames(ctx, []*prescriptionifacev1.Prescription{rx})
	return rx
}
