package channel

import (
	"context"
	"errors"
	"fmt"
	"slices"
	"strings"
	"time"

	"connectrpc.com/connect"
	"gorm.io/gorm"

	posifacev1 "github.com/justmart/backend/gen/pos_iface/v1"
	"github.com/justmart/backend/internal/auth"
	"github.com/justmart/backend/internal/model"
	"github.com/justmart/backend/internal/service/common"
)

const (
	maxName     = 30
	maxChannels = 20
	// defaultRoundTo: a marked-up price rounds to Rp 500 unless set.
	defaultRoundTo = 500
)

func internal(err error) error { return connect.NewError(connect.CodeInternal, err) }

// scope is the caller and the outlet (warehouse) they work in.
func (s *ChannelService) scope(ctx context.Context) (auth.Principal, string, error) {
	caller, err := auth.MustPrincipal(ctx)
	if err != nil {
		return caller, "", err
	}
	wh, err := common.ResolveWarehouse(ctx, s.db, caller)
	return caller, wh, err
}

// input is a Create/UpdateChannel request, checked.
type input struct {
	name                   string
	markupBP, commissionBP int32
	roundTo, fee           int64
	accountID              string
	newAccount, enabled    bool
}

func checkInput(m *posifacev1.ChannelInput) (input, error) {
	if m == nil {
		return input{}, common.TokenError(connect.CodeInvalidArgument, "channel.name_required")
	}
	in := input{
		name: strings.TrimSpace(m.Name), markupBP: m.MarkupBp, commissionBP: m.CommissionBp,
		roundTo: m.RoundTo, fee: m.CommissionFee, accountID: strings.TrimSpace(m.AccountId),
		newAccount: m.NewAccount, enabled: m.Enabled,
	}
	switch {
	case in.name == "":
		return in, common.TokenError(connect.CodeInvalidArgument, "channel.name_required")
	case len([]rune(in.name)) > maxName:
		return in, common.TokenError(connect.CodeInvalidArgument, "channel.name_too_long")
	case in.markupBP < 0 || in.markupBP > common.MaxChannelMarkupBP:
		return in, common.TokenError(connect.CodeInvalidArgument, "channel.markup_invalid")
	case in.commissionBP < 0 || in.commissionBP > 10000:
		return in, common.TokenError(connect.CodeInvalidArgument, "channel.commission_invalid")
	case in.fee < 0 || in.fee > 1_000_000:
		return in, common.TokenError(connect.CodeInvalidArgument, "channel.fee_invalid")
	}
	if in.roundTo == 0 {
		in.roundTo = defaultRoundTo
	}
	if !slices.Contains(common.RoundToChoices, in.roundTo) {
		return in, common.TokenError(connect.CodeInvalidArgument, "channel.round_invalid")
	}
	if in.accountID == "" && !in.newAccount {
		return in, common.TokenError(connect.CodeInvalidArgument, "channel.account_required")
	}
	return in, nil
}

// nameTaken: another live channel of the outlet has this name (any case).
func nameTaken(tx *gorm.DB, wh, name, except string) (bool, error) {
	q := tx.Model(&model.SalesChannel{}).Where("warehouse_id = ? AND active = ? AND lower(name) = ?", wh, true, strings.ToLower(name))
	if except != "" {
		q = q.Where("id <> ?", except)
	}
	var n int64
	err := q.Count(&n).Error
	return n > 0, err
}

// resolveAccount returns the account the channel pays into: the one named
// (it must exist and not be archived), or a new e-wallet "Dompet <name>"
// (a free name: "Dompet GoFood 2" when the first is taken).
func resolveAccount(tx *gorm.DB, caller auth.Principal, in input) (string, error) {
	if !in.newAccount {
		var acc model.FinancialAccount
		if err := tx.Where("id = ?", in.accountID).Limit(1).Find(&acc).Error; err != nil {
			return "", internal(err)
		}
		if acc.ID == "" || acc.Status != "ACTIVE" {
			return "", common.TokenError(connect.CodeNotFound, "channel.account_not_found")
		}
		return acc.ID, nil
	}
	base := "Dompet " + in.name
	name := base
	for i := 2; ; i++ {
		taken, err := common.ExistsBy(tx, &model.FinancialAccount{}, "lower(name) = ?", strings.ToLower(name))
		if err != nil {
			return "", internal(err)
		}
		if !taken {
			break
		}
		if i > 50 {
			return "", common.TokenError(connect.CodeAlreadyExists, "channel.account_name_taken")
		}
		name = fmt.Sprintf("%s %d", base, i)
	}
	now := time.Now()
	acc := model.FinancialAccount{
		Type: "EWALLET", Name: name, Provider: in.name, Status: "ACTIVE",
		CreatedBy: caller.UserID, CreatedAt: now, UpdatedAt: now,
	}
	if err := tx.Create(&acc).Error; err != nil {
		return "", internal(err)
	}
	return acc.ID, nil
}

// findChannel loads a live channel of the outlet (channel.not_found).
func findChannel(tx *gorm.DB, wh, id string) (*model.SalesChannel, error) {
	var ch model.SalesChannel
	err := tx.Where("id = ? AND warehouse_id = ? AND active = ?", id, wh, true).First(&ch).Error
	if errors.Is(err, gorm.ErrRecordNotFound) {
		return nil, common.TokenError(connect.CodeNotFound, "channel.not_found")
	}
	if err != nil {
		return nil, internal(err)
	}
	return &ch, nil
}

// views builds the proto channels with their account names and own-price
// counts (batched).
func views(tx *gorm.DB, chs []model.SalesChannel) ([]*posifacev1.SalesChannel, error) {
	out := make([]*posifacev1.SalesChannel, 0, len(chs))
	if len(chs) == 0 {
		return out, nil
	}
	var accIDs, ids []string
	for _, c := range chs {
		ids = append(ids, c.ID)
		if c.AccountID != nil {
			accIDs = append(accIDs, *c.AccountID)
		}
	}
	names := map[string]string{}
	if len(accIDs) > 0 {
		var accs []model.FinancialAccount
		if err := tx.Select("id, name").Where("id IN ?", accIDs).Find(&accs).Error; err != nil {
			return nil, internal(err)
		}
		for _, a := range accs {
			names[a.ID] = a.Name
		}
	}
	var counts []struct {
		ChannelID string
		N         int32
	}
	if err := tx.Model(&model.SalesChannelPrice{}).Select("channel_id, COUNT(*) AS n").
		Where("channel_id IN ?", ids).Group("channel_id").Scan(&counts).Error; err != nil {
		return nil, internal(err)
	}
	own := map[string]int32{}
	for _, c := range counts {
		own[c.ChannelID] = c.N
	}
	for _, c := range chs {
		out = append(out, &posifacev1.SalesChannel{
			Id: c.ID, Name: c.Name, Enabled: c.Enabled, MarkupBp: c.MarkupBP, RoundTo: c.RoundTo,
			CommissionBp: c.CommissionBP, CommissionFee: c.CommissionFee,
			AccountId: common.Deref(c.AccountID), AccountName: names[common.Deref(c.AccountID)],
			SortOrder: c.SortOrder, OwnPrices: own[c.ID],
		})
	}
	return out, nil
}

func view(tx *gorm.DB, ch *model.SalesChannel) (*posifacev1.SalesChannel, error) {
	v, err := views(tx, []model.SalesChannel{*ch})
	if err != nil {
		return nil, err
	}
	return v[0], nil
}

// basePrice is a product's base-unit Kasir price.
func basePrice(tx *gorm.DB, p *model.Product) (int64, error) {
	var u model.ProductUnit
	if err := tx.Where("product_id = ? AND is_base = ?", p.ID, true).Limit(1).Find(&u).Error; err != nil {
		return 0, err
	}
	if u.ID != "" {
		return u.SellPrice, nil
	}
	return p.UnitPrice, nil
}

// pricesFor is a menu item on every live channel of the outlet.
func pricesFor(tx *gorm.DB, wh string, p *model.Product) (int64, []*posifacev1.ProductChannelPrice, error) {
	kasir, err := basePrice(tx, p)
	if err != nil {
		return 0, nil, internal(err)
	}
	var chs []model.SalesChannel
	if err := tx.Where("warehouse_id = ? AND active = ?", wh, true).Order("sort_order, name, id").Find(&chs).Error; err != nil {
		return 0, nil, internal(err)
	}
	var rows []model.SalesChannelPrice
	if len(chs) > 0 {
		ids := make([]string, len(chs))
		for i, c := range chs {
			ids[i] = c.ID
		}
		if err := tx.Where("product_id = ? AND channel_id IN ?", p.ID, ids).Find(&rows).Error; err != nil {
			return 0, nil, internal(err)
		}
	}
	own := map[string]int64{}
	for _, r := range rows {
		own[r.ChannelID] = r.Price
	}
	out := make([]*posifacev1.ProductChannelPrice, 0, len(chs))
	for _, c := range chs {
		mk := common.ChannelPrice(kasir, c.MarkupBP, c.RoundTo)
		row := &posifacev1.ProductChannelPrice{
			ChannelId: c.ID, ChannelName: c.Name, Enabled: c.Enabled, Price: mk, MarkupPrice: mk,
			MarkupBp: c.MarkupBP, CommissionBp: c.CommissionBP, CommissionFee: c.CommissionFee,
		}
		if v, ok := own[c.ID]; ok {
			row.Price, row.Own = v, true
		}
		out = append(out, row)
	}
	return kasir, out, nil
}

// loadMenuItem loads a product that is sold (a menu item, not an ingredient).
func loadMenuItem(tx *gorm.DB, id string) (*model.Product, error) {
	var p model.Product
	err := tx.Where("id = ?", id).First(&p).Error
	if errors.Is(err, gorm.ErrRecordNotFound) {
		return nil, common.TokenError(connect.CodeNotFound, "channel.product_not_found")
	}
	if err != nil {
		return nil, internal(err)
	}
	return &p, nil
}
