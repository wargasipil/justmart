package events

import (
	"time"

	"gorm.io/gorm"
)

// FoldedUpTo is the moment up to which subscriber has applied every event of topics: the creation time of the oldest
// event it has not applied yet, or now when none is waiting. Every change made before it is in what the subscriber
// keeps. A report shows it as its "as of" time.
func FoldedUpTo(tx *gorm.DB, subscriber string, topics ...string) (time.Time, error) {
	var oldest []time.Time
	err := tx.Model(&Outbox{}).
		Where("done_at IS NULL AND topic IN ?", topics).
		Where("NOT EXISTS (SELECT 1 FROM event_consumed c WHERE c.outbox_id = event_outbox.id AND c.subscriber = ?)", subscriber).
		Order("id").Limit(1).
		Pluck("created_at", &oldest).Error
	if err != nil {
		return time.Time{}, err
	}
	if len(oldest) == 0 {
		return time.Now(), nil
	}
	return oldest[0], nil
}
