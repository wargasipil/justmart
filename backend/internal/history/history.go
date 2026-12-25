// Package history is the document history ("Riwayat", card HS1): one
// append-only log of what people did on a document (a restock order, a
// sale, a supplier return). Every write path calls Record inside the SAME
// transaction as its action, so a refused or failed action leaves no line.
//
// The actor is the logged-in user of the request (auth principal); their
// name and role are a SNAPSHOT taken now, so renaming or removing the user
// later does not rewrite old lines. Automatic steps (an order closing
// itself) are written by RecordSystem and read "Sistem". The detail is a
// JSON object of facts (amounts, numbers, reason, the draft diff), never
// prose: the screen renders it in id or en. docs/history.md lists every
// action and its detail.
package history

import (
	"context"
	"encoding/json"
	"fmt"
	"time"

	"github.com/google/uuid"
	"gorm.io/gorm"

	authifacev1 "github.com/justmart/backend/gen/auth_iface/v1"
	historyifacev1 "github.com/justmart/backend/gen/history_iface/v1"
	"github.com/justmart/backend/internal/auth"
)

// Document types.
const (
	DocPurchaseOrder  = "PURCHASE_ORDER"
	DocSale           = "SALE"
	DocSupplierReturn = "SUPPLIER_RETURN"
)

// Event is one row of document_events.
type Event struct {
	ID        string  `gorm:"primaryKey;type:uuid"`
	DocType   string  `gorm:"column:doc_type"`
	DocID     string  `gorm:"column:doc_id;type:uuid"`
	Seq       int64   `gorm:"column:seq"`
	Action    string  `gorm:"column:action"`
	ActorID   *string `gorm:"column:actor_id;type:uuid"`
	ActorName string  `gorm:"column:actor_name"`
	ActorRole string  `gorm:"column:actor_role"`
	Detail    string  `gorm:"column:detail"`
	CreatedAt time.Time
}

func (Event) TableName() string { return "document_events" }

// D is a detail object.
type D = map[string]any

// Record writes one line for docID, done by the request's logged-in user.
// A context with no principal (a background job) writes a "Sistem" line.
func Record(ctx context.Context, tx *gorm.DB, docType, docID, action string, detail any) error {
	p, ok := auth.PrincipalFromContext(ctx)
	if !ok || p.UserID == "" {
		return RecordSystemAt(tx, docType, docID, action, detail, time.Now())
	}
	return RecordBy(tx, p.UserID, p.Role, docType, docID, action, detail)
}

// RecordBy writes one line done by userID (role = the principal's role, used
// when the user row has none).
func RecordBy(tx *gorm.DB, userID, role, docType, docID, action string, detail any) error {
	var u struct {
		Name string
		Role string
	}
	if userID != "" {
		if err := tx.Table("users").Select("name", "role").Where("id = ?", userID).Limit(1).Scan(&u).Error; err != nil {
			return fmt.Errorf("history: actor: %w", err)
		}
	}
	if u.Role == "" {
		u.Role = role
	}
	var actor *string
	if userID != "" {
		id := userID
		actor = &id
	}
	return write(tx, docType, docID, action, actor, u.Name, u.Role, detail, time.Now())
}

// RecordSystemAt writes an automatic step ("Sistem") dated at.
func RecordSystemAt(tx *gorm.DB, docType, docID, action string, detail any, at time.Time) error {
	return write(tx, docType, docID, action, nil, "", "", detail, at)
}

func write(tx *gorm.DB, docType, docID, action string, actor *string, name, role string, detail any, at time.Time) error {
	if docID == "" {
		return fmt.Errorf("history: %s without a document id", action)
	}
	body := "{}"
	if detail != nil {
		b, err := json.Marshal(detail)
		if err != nil {
			return fmt.Errorf("history: detail: %w", err)
		}
		body = string(b)
	}
	var seq int64
	if err := tx.Model(&Event{}).Where("doc_type = ? AND doc_id = ?", docType, docID).
		Select("COALESCE(MAX(seq), 0)").Scan(&seq).Error; err != nil {
		return fmt.Errorf("history: seq: %w", err)
	}
	ev := Event{
		ID: uuid.NewString(), DocType: docType, DocID: docID, Seq: seq + 1, Action: action,
		ActorID: actor, ActorName: name, ActorRole: role, Detail: body, CreatedAt: at,
	}
	if err := tx.Create(&ev).Error; err != nil {
		return fmt.Errorf("history: write: %w", err)
	}
	return nil
}

// List is one document's lines, newest first (seq DESC), paged.
func List(db *gorm.DB, docType, docID string, limit, offset int) ([]*historyifacev1.DocumentEvent, int64, error) {
	q := func() *gorm.DB {
		return db.Model(&Event{}).Where("doc_type = ? AND doc_id = ?", docType, docID)
	}
	var total int64
	if err := q().Count(&total).Error; err != nil {
		return nil, 0, err
	}
	var rows []Event
	if err := q().Order("seq DESC").Order("created_at DESC").Offset(offset).Limit(limit).Find(&rows).Error; err != nil {
		return nil, 0, err
	}
	out := make([]*historyifacev1.DocumentEvent, len(rows))
	for i := range rows {
		out[i] = ToProto(&rows[i])
	}
	return out, total, nil
}

// ToProto converts a row.
func ToProto(e *Event) *historyifacev1.DocumentEvent {
	out := &historyifacev1.DocumentEvent{
		Id:         e.ID,
		Action:     e.Action,
		ActorName:  e.ActorName,
		ActorRole:  RoleToProto(e.ActorRole),
		AtUnix:     e.CreatedAt.Unix(),
		DetailJson: e.Detail,
	}
	if e.ActorID != nil {
		out.ActorUserId = *e.ActorID
	} else {
		out.System = true
	}
	return out
}

// RoleToProto maps the stored role string to the proto enum.
func RoleToProto(s string) authifacev1.Role {
	switch s {
	case "OWNER":
		return authifacev1.Role_ROLE_OWNER
	case "PHARMACIST":
		return authifacev1.Role_ROLE_PHARMACIST
	case "CASHIER":
		return authifacev1.Role_ROLE_CASHIER
	case "APOTEKER":
		return authifacev1.Role_ROLE_APOTEKER
	case "WAITER":
		return authifacev1.Role_ROLE_WAITER
	case "KITCHEN":
		return authifacev1.Role_ROLE_KITCHEN
	default:
		return authifacev1.Role_ROLE_UNSPECIFIED
	}
}

// Action tokens (docs/history.md). The screen maps each to its text.
const (
	// Restock orders.
	POCreated          = "po.created"
	POEdited           = "po.edited"
	POSent             = "po.sent"
	POReceived         = "po.received"
	POReceiptCancelled = "po.receipt_cancelled"
	POReceiptReplaced  = "po.receipt_replaced"
	POReturned         = "po.returned"
	POPaid             = "po.paid"
	POClosed           = "po.closed"
	POShortClosed      = "po.short_closed"
	POVoided           = "po.voided"
	// Supplier returns.
	RTNCreated   = "rtn.created"
	RTNSent      = "rtn.sent"
	RTNSettled   = "rtn.settled"
	RTNDone      = "rtn.done"
	RTNCancelled = "rtn.cancelled"
	// Sales.
	SaleCreated         = "sale.created"
	SalePaymentReceived = "sale.payment_received"
	SaleRefunded        = "sale.refunded"
	SaleVoided          = "sale.voided"
	SaleReceiptPrinted  = "sale.receipt_printed"
	SaleReceiptShared   = "sale.receipt_shared"
	SaleRxAttached      = "sale.rx_attached"
	SaleRxDetached      = "sale.rx_detached"
	// Restaurant.
	SaleTableOpened   = "sale.table_opened"
	SaleSent          = "sale.sent"
	SaleItemVoided    = "sale.item_voided"
	SaleBillRequested = "sale.bill_requested"
	SaleTableMoved    = "sale.table_moved"
	SaleMerged        = "sale.merged"
	SaleSplit         = "sale.split"
	SaleServed        = "sale.served"
	SalePartPaid      = "sale.part_paid"
)
