package finance

import (
	"context"
	"errors"
	"fmt"
	"sort"
	"strings"
	"time"

	"connectrpc.com/connect"
	"gorm.io/gorm"

	financeifacev1 "github.com/justmart/backend/gen/finance_iface/v1"
	"github.com/justmart/backend/internal/auth"
	"github.com/justmart/backend/internal/errs"
	"github.com/justmart/backend/internal/model"
	"github.com/justmart/backend/internal/service/common"
)

// loadAccount reads an account without locking it.
func loadAccount(tx *gorm.DB, id string) (*model.FinancialAccount, error) {
	if strings.TrimSpace(id) == "" {
		return nil, errAccountNotFound(id)
	}
	var a model.FinancialAccount
	if err := tx.Where("id = ?", id).First(&a).Error; err != nil {
		if errors.Is(err, gorm.ErrRecordNotFound) {
			return nil, errAccountNotFound(id)
		}
		return nil, connect.NewError(connect.CodeInternal, err)
	}
	return &a, nil
}

// lockAccount reads an account FOR UPDATE (Postgres; SQLite is single-writer).
// Every balance change goes through a locked read, so two posts to one account
// can't both read the same balance.
func lockAccount(tx *gorm.DB, id string) (*model.FinancialAccount, error) {
	if strings.TrimSpace(id) == "" {
		return nil, errAccountNotFound(id)
	}
	var a model.FinancialAccount
	if err := common.RowLock(tx).Where("id = ?", id).First(&a).Error; err != nil {
		if errors.Is(err, gorm.ErrRecordNotFound) {
			return nil, errAccountNotFound(id)
		}
		return nil, connect.NewError(connect.CodeInternal, err)
	}
	return &a, nil
}

// lockAccounts locks several accounts in id order, so two transfers between
// the same pair in opposite directions can't deadlock on Postgres.
func lockAccounts(tx *gorm.DB, ids ...string) (map[string]*model.FinancialAccount, error) {
	sorted := append([]string(nil), ids...)
	sort.Strings(sorted)
	out := make(map[string]*model.FinancialAccount, len(ids))
	for _, id := range sorted {
		if _, ok := out[id]; ok {
			continue
		}
		a, err := lockAccount(tx, id)
		if err != nil {
			return nil, err
		}
		out[id] = a
	}
	return out, nil
}

// entryArgs describes one statement line; "" means NULL for the id fields.
type entryArgs struct {
	Kind              string
	Amount            int64
	OccurredAt        time.Time
	Note              string
	ActorID           string
	GroupID           string
	CounterAccountID  string
	SaleID            string
	SupplierPaymentID string
	SalePaymentID     string
	WarehouseID       string
	CategoryID        string
	Counterparty      string
	ReversalOf        string
	// OriginalOccurredAt is set when an event-fed entry was moved out of a
	// closed period (OccurredAt is then the first open day).
	OriginalOccurredAt *time.Time
	FixedAssetID       string
	TaxPaymentID       string
	// Buka / Tutup kasir (card R4): the closed shift (Selisih kas) or the
	// shift's kas masuk / keluar move this entry posts.
	ShiftID     string
	ShiftMoveID string
	// Money a supplier paid back (card RT1).
	SupplierRefundID string
}

func nullable(s string) *string {
	if s == "" {
		return nil
	}
	return &s
}

// post is THE write path: it appends one entry to acc (which the caller has
// locked in this transaction) and moves acc's balance by a.Amount. seq and
// balance_after follow entry order. Balances may go below zero (shown as a
// warning, never refused).
func post(tx *gorm.DB, acc *model.FinancialAccount, a entryArgs) (*model.FinancialAccountEntry, error) {
	if a.Amount == 0 && a.Kind != kindOpening {
		return nil, fmt.Errorf("finance: a %s entry of 0", a.Kind)
	}
	acc.EntrySeq++
	acc.Balance += a.Amount
	now := time.Now()
	acc.UpdatedAt = now
	e := model.FinancialAccountEntry{
		AccountID:          acc.ID,
		Seq:                acc.EntrySeq,
		Kind:               a.Kind,
		Amount:             a.Amount,
		BalanceAfter:       acc.Balance,
		OccurredAt:         a.OccurredAt,
		Note:               a.Note,
		ActorID:            nullable(a.ActorID),
		GroupID:            nullable(a.GroupID),
		CounterAccountID:   nullable(a.CounterAccountID),
		SaleID:             nullable(a.SaleID),
		SupplierPaymentID:  nullable(a.SupplierPaymentID),
		SalePaymentID:      nullable(a.SalePaymentID),
		WarehouseID:        nullable(a.WarehouseID),
		CategoryID:         nullable(a.CategoryID),
		Counterparty:       a.Counterparty,
		ReversalOf:         nullable(a.ReversalOf),
		OriginalOccurredAt: a.OriginalOccurredAt,
		FixedAssetID:       nullable(a.FixedAssetID),
		TaxPaymentID:       nullable(a.TaxPaymentID),
		ShiftID:            nullable(a.ShiftID),
		ShiftMoveID:        nullable(a.ShiftMoveID),
		SupplierRefundID:   nullable(a.SupplierRefundID),
		CreatedAt:          now,
	}
	if err := tx.Create(&e).Error; err != nil {
		return nil, connect.NewError(connect.CodeInternal, err)
	}
	if err := tx.Model(&model.FinancialAccount{}).Where("id = ?", acc.ID).Updates(map[string]any{
		"balance":    acc.Balance,
		"entry_seq":  acc.EntrySeq,
		"updated_at": now,
	}).Error; err != nil {
		return nil, connect.NewError(connect.CodeInternal, err)
	}
	return &e, nil
}

// occurredAt turns a request's "when" (unix seconds, 0 = now) into a time,
// refusing the future: money that has not moved yet is not on the books.
func (s *FinanceService) occurredAt(unixSec int64) (time.Time, error) {
	now := s.now()
	if unixSec == 0 {
		return now, nil
	}
	t := time.Unix(unixSec, 0)
	if t.After(now.Add(time.Minute)) {
		return time.Time{}, errDateInFuture(unixSec)
	}
	return t, nil
}

// accountFilters is the predicate ListAccounts and GetAccountsSummary share,
// so the summary tiles always describe exactly the listed set.
func accountFilters(db *gorm.DB, query string, typ financeifacev1.AccountType, includeArchived bool) func(*gorm.DB) *gorm.DB {
	op := common.LikeOp(db)
	query = strings.TrimSpace(query)
	return func(q *gorm.DB) *gorm.DB {
		if !includeArchived {
			q = q.Where("status = ?", statusActive)
		}
		if t := typeToString(typ); t != "" {
			q = q.Where("type = ?", t)
		}
		if query != "" {
			like := "%" + query + "%"
			q = q.Where(fmt.Sprintf("(name %[1]s ? OR provider %[1]s ? OR account_number %[1]s ?)", op), like, like, like)
		}
		return q
	}
}

// warehouseUse counts, per account id, the warehouses whose cash or non-cash
// takings land in it.
func warehouseUse(tx *gorm.DB, ids []string) (map[string]int32, error) {
	out := make(map[string]int32, len(ids))
	if len(ids) == 0 {
		return out, nil
	}
	var rows []model.Warehouse
	if err := tx.Select("id, cash_account_id, non_cash_account_id").
		Where("cash_account_id IN ? OR non_cash_account_id IN ?", ids, ids).Find(&rows).Error; err != nil {
		return nil, connect.NewError(connect.CodeInternal, err)
	}
	for _, w := range rows {
		cash, nonCash := common.Deref(w.CashAccountID), common.Deref(w.NonCashAccountID)
		if cash != "" {
			out[cash]++
		}
		if nonCash != "" && nonCash != cash {
			out[nonCash]++
		}
	}
	return out, nil
}

// accountFields are the editable fields of an account, cleaned.
type accountFields struct {
	name, provider, number, holder, description string
}

func cleanFields(name, provider, number, holder, description string) accountFields {
	return accountFields{
		name:        strings.TrimSpace(name),
		provider:    strings.TrimSpace(provider),
		number:      strings.TrimSpace(number),
		holder:      strings.TrimSpace(holder),
		description: strings.TrimSpace(description),
	}
}

// validate checks the fields for an account of type typ (a cash box has no
// account number, a bank account or e-wallet must have one) and that the name
// is free (case-insensitive, archived accounts included). exceptID is the
// account being edited.
func (f *accountFields) validate(tx *gorm.DB, typ, exceptID string) error {
	if f.name == "" {
		return errs.Required("finance.name_required", "name")
	}
	if typ == typeCash {
		f.number = ""
	} else if f.number == "" {
		return errs.Required("finance.account_number_required", "account_number")
	}
	q := tx.Model(&model.FinancialAccount{}).Where("LOWER(name) = LOWER(?)", f.name)
	if exceptID != "" {
		q = q.Where("id <> ?", exceptID)
	}
	var n int64
	if err := q.Count(&n).Error; err != nil {
		return connect.NewError(connect.CodeInternal, err)
	}
	if n > 0 {
		return errNameTaken(tx, f.name, exceptID)
	}
	return nil
}

// entryDocsFor loads the sale and purchase-order numbers a page of entries
// shows, in three batched queries (no N+1).
func entryDocsFor(tx *gorm.DB, entries []model.FinancialAccountEntry) (*entryDocs, error) {
	docs := &entryDocs{saleNo: map[string]string{}, payPO: map[string]string{}, poNo: map[string]string{},
		catName: map[string]string{}, undone: map[string]string{}, actor: map[string]actorRef{}, refund: map[string]refundRef{}}
	var saleIDs, payIDs, catIDs, entryIDs, actorIDs, refundIDs []string
	for _, e := range entries {
		entryIDs = append(entryIDs, e.ID)
		if e.ActorID != nil {
			actorIDs = append(actorIDs, *e.ActorID)
		}
		if e.CategoryID != nil {
			catIDs = append(catIDs, *e.CategoryID)
		}
		if e.SaleID != nil {
			saleIDs = append(saleIDs, *e.SaleID)
		}
		if e.SupplierPaymentID != nil {
			payIDs = append(payIDs, *e.SupplierPaymentID)
		}
		if e.SupplierRefundID != nil {
			refundIDs = append(refundIDs, *e.SupplierRefundID)
		}
	}
	if len(saleIDs) > 0 {
		var sales []model.Sale
		if err := tx.Select("id, sale_no").Where("id IN ?", saleIDs).Find(&sales).Error; err != nil {
			return nil, err
		}
		for _, s := range sales {
			docs.saleNo[s.ID] = common.Deref(s.SaleNo)
		}
	}
	if len(payIDs) > 0 {
		var pays []model.SupplierPayment
		if err := tx.Select("id, purchase_order_id").Where("id IN ?", payIDs).Find(&pays).Error; err != nil {
			return nil, err
		}
		var poIDs []string
		for _, p := range pays {
			docs.payPO[p.ID] = p.PurchaseOrderID
			poIDs = append(poIDs, p.PurchaseOrderID)
		}
		var pos []model.PurchaseOrder
		if err := tx.Select("id, po_no").Where("id IN ?", poIDs).Find(&pos).Error; err != nil {
			return nil, err
		}
		for _, po := range pos {
			docs.poNo[po.ID] = common.Deref(po.PoNo)
		}
	}
	if len(catIDs) > 0 {
		var cats []model.FinanceCategory
		if err := tx.Select("id, name").Where("id IN ?", common.DedupeIDs(catIDs)).Find(&cats).Error; err != nil {
			return nil, err
		}
		for _, c := range cats {
			docs.catName[c.ID] = c.Name
		}
	}
	if len(entryIDs) > 0 {
		var revs []model.FinancialAccountEntry
		if err := tx.Select("id, reversal_of").Where("reversal_of IN ?", entryIDs).Find(&revs).Error; err != nil {
			return nil, err
		}
		for _, r := range revs {
			docs.undone[common.Deref(r.ReversalOf)] = r.ID
		}
	}
	if len(refundIDs) > 0 {
		// A supplier refund's supplier, and for Uang kembali the return its
		// settlement belongs to (Cairkan saldo has no settlement).
		var refs []refundRef
		if err := tx.Table("supplier_refunds AS sr").
			Select("sr.id AS id, sr.supplier_id AS supplier_id, s.name AS supplier_name, pr.id AS return_id, pr.return_no AS return_no").
			Joins("LEFT JOIN suppliers s ON s.id = sr.supplier_id").
			Joins("LEFT JOIN purchase_return_settlements prs ON prs.id = sr.purchase_return_settlement_id").
			Joins("LEFT JOIN purchase_returns pr ON pr.id = prs.purchase_return_id").
			Where("sr.id IN ?", common.DedupeIDs(refundIDs)).Scan(&refs).Error; err != nil {
			return nil, err
		}
		for _, r := range refs {
			docs.refund[r.ID] = r
		}
	}
	if len(actorIDs) > 0 {
		var users []actorRef
		if err := tx.Table("users").Select("id, name, role").Where("id IN ?", common.DedupeIDs(actorIDs)).Scan(&users).Error; err != nil {
			return nil, err
		}
		for _, u := range users {
			docs.actor[u.ID] = u
		}
	}
	return docs, nil
}

// refundRef is what a SUPPLIER_REFUND entry names (card RF1): the supplier,
// and the return when the money settled one (nil for Cairkan saldo).
type refundRef struct {
	ID           string
	SupplierID   string
	SupplierName string
	ReturnID     *string
	ReturnNo     *string
}

// actorRef is a user as the "Oleh" column shows them (card HS1).
type actorRef struct {
	ID   string
	Name string
	Role string
}

// entriesOut converts freshly posted entries with their document numbers and
// category names (one batched lookup).
func entriesOut(tx *gorm.DB, rows ...*model.FinancialAccountEntry) ([]*financeifacev1.AccountEntry, error) {
	vals := make([]model.FinancialAccountEntry, 0, len(rows))
	for _, r := range rows {
		if r != nil {
			vals = append(vals, *r)
		}
	}
	docs, err := entryDocsFor(tx, vals)
	if err != nil {
		return nil, connect.NewError(connect.CodeInternal, err)
	}
	out := make([]*financeifacev1.AccountEntry, len(rows))
	for i, r := range rows {
		if r != nil {
			out[i] = entryToProto(r, docs)
		}
	}
	return out, nil
}

// postableAt resolves a hand posting's date (0 = now; never the future) and
// refuses one inside the closed period (Tutup buku).
func (s *FinanceService) postableAt(tx *gorm.DB, unixSec int64) (time.Time, error) {
	when, err := s.occurredAt(unixSec)
	if err != nil {
		return time.Time{}, err
	}
	if err := common.RefuseClosedPeriod(tx, when); err != nil {
		return time.Time{}, err
	}
	return when, nil
}

// categorized is one RecordIncome / RecordExpense call.
type categorized struct {
	accountID, categoryID, note, counterparty string
	amount, occurredOn                        int64
	kind                                      string // kindIncome | kindExpense
}

// recordCategorized posts other income (+) or an expense (-) with an active
// category of the matching list. Active accounts only; a date inside the
// closed period is refused.
func (s *FinanceService) recordCategorized(ctx context.Context, c categorized) (*financeifacev1.AccountEntry, error) {
	caller, err := auth.MustPrincipal(ctx)
	if err != nil {
		return nil, err
	}
	if c.amount <= 0 {
		return nil, errAmount("amount", 1)
	}
	wantCat, amount := categoryIncome, c.amount
	if c.kind == kindExpense {
		wantCat, amount = categoryExpense, -c.amount
	}
	if strings.TrimSpace(c.categoryID) == "" {
		return nil, errs.Required("finance.category_required", "category_id")
	}
	var e *model.FinancialAccountEntry
	var out []*financeifacev1.AccountEntry
	err = s.db.WithContext(ctx).Transaction(func(tx *gorm.DB) error {
		when, err := s.postableAt(tx, c.occurredOn)
		if err != nil {
			return err
		}
		cat, err := loadCategory(tx, c.categoryID)
		if err != nil {
			return err
		}
		if cat.Kind != wantCat {
			return errCategoryKindMismatch(cat, wantCat)
		}
		if !cat.Active {
			return errCategoryArchived(cat)
		}
		acc, err := lockAccount(tx, c.accountID)
		if err != nil {
			return err
		}
		if acc.Status != statusActive {
			return errArchived(acc)
		}
		if e, err = post(tx, acc, entryArgs{Kind: c.kind, Amount: amount, OccurredAt: when,
			Note: strings.TrimSpace(c.note), ActorID: caller.UserID, CategoryID: cat.ID,
			Counterparty: strings.TrimSpace(c.counterparty)}); err != nil {
			return err
		}
		out, err = entriesOut(tx, e)
		return err
	})
	if err != nil {
		return nil, common.AsConnectErr(err)
	}
	return out[0], nil
}

func loadCategory(tx *gorm.DB, id string) (*model.FinanceCategory, error) {
	if strings.TrimSpace(id) == "" {
		return nil, errCategoryNotFound(id)
	}
	var c model.FinanceCategory
	if err := tx.Where("id = ?", id).First(&c).Error; err != nil {
		if errors.Is(err, gorm.ErrRecordNotFound) {
			return nil, errCategoryNotFound(id)
		}
		return nil, connect.NewError(connect.CodeInternal, err)
	}
	return &c, nil
}
