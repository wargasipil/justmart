package statement

import (
	"context"
	"time"

	"connectrpc.com/connect"

	errorifacev1 "github.com/justmart/backend/gen/error_iface/v1"
	financeifacev1 "github.com/justmart/backend/gen/finance_iface/v1"
	"github.com/justmart/backend/internal/errs"
	"github.com/justmart/backend/internal/service/common"
)

// GetFinancialStatements computes one column of every statement for [from,
// to): the Laba rugi over the range, the Posisi keuangan as of `to` (and as
// of `from`, for the equity statement), Arus kas, Perubahan ekuitas and the
// notes' breakdowns as of `to`. The frontend asks once per column (this
// period, then the previous one when comparing).
func (s *Service) GetFinancialStatements(
	ctx context.Context,
	req *connect.Request[financeifacev1.GetFinancialStatementsRequest],
) (*connect.Response[financeifacev1.GetFinancialStatementsResponse], error) {
	if req.Msg.FromUnix <= 0 || req.Msg.ToUnix <= req.Msg.FromUnix {
		return nil, errs.Invalid("statement.range_invalid", &errorifacev1.InvalidFieldErr{Field: "period"})
	}
	from, to := time.Unix(req.Msg.FromUnix, 0), time.Unix(req.Msg.ToUnix, 0)
	if to.Sub(from) > maxStatementDays*24*time.Hour {
		return nil, errs.Invalid("statement.range_too_long", &errorifacev1.InvalidFieldErr{Field: "period", Rule: "max_days", Max: maxStatementDays - 1})
	}
	db := s.db.WithContext(ctx)
	settings, err := LoadSettings(ctx, db)
	if err != nil {
		return nil, err
	}
	rule := ruleOf(settings)
	assets, err := loadAssets(db)
	if err != nil {
		return nil, connect.NewError(connect.CodeInternal, err)
	}
	cats, err := categoryNames(db)
	if err != nil {
		return nil, connect.NewError(connect.CodeInternal, err)
	}
	internal := func(err error) error { return connect.NewError(connect.CodeInternal, err) }

	income, err := profitOf(db, rule, assets, cats, from, to)
	if err != nil {
		return nil, internal(err)
	}
	before, err := profitOf(db, rule, assets, cats, allTime, from)
	if err != nil {
		return nil, internal(err)
	}
	end, err := positionAt(db, rule, assets, to)
	if err != nil {
		return nil, internal(err)
	}
	start, err := positionAt(db, rule, assets, from)
	if err != nil {
		return nil, internal(err)
	}
	closeEquity(end.bs, before.NetProfit, income.NetProfit)
	// As of `from`, everything earned so far is retained earnings.
	closeEquity(start.bs, before.NetProfit, 0)

	equity := &financeifacev1.EquityChanges{
		OpeningCapital:  start.bs.Capital - start.bs.Drawings,
		OpeningRetained: before.NetProfit,
		CapitalIn:       end.bs.Capital - start.bs.Capital,
		Drawings:        end.bs.Drawings - start.bs.Drawings,
		NetProfit:       income.NetProfit,
	}
	equity.OpeningEquity = equity.OpeningCapital + equity.OpeningRetained
	equity.ClosingCapital = equity.OpeningCapital + equity.CapitalIn - equity.Drawings
	equity.ClosingRetained = equity.OpeningRetained + equity.NetProfit
	equity.ClosingEquity = equity.ClosingCapital + equity.ClosingRetained

	cf, err := cashFlowOf(db, from, to)
	if err != nil {
		return nil, internal(err)
	}

	months, err := owedMonths(db, rule, to)
	if err != nil {
		return nil, internal(err)
	}
	end.notes.TaxOwed = months

	closed, err := common.BooksClosedThrough(db)
	if err != nil {
		return nil, internal(err)
	}
	final := false
	if closed != "" {
		if openFrom, err := common.OpenFromDate(closed); err == nil {
			final = !to.After(openFrom)
		}
	}
	return connect.NewResponse(&financeifacev1.GetFinancialStatementsResponse{
		Income:         income,
		Balance:        end.bs,
		OpeningBalance: start.bs,
		CashFlow:       cf,
		Equity:         equity,
		Notes:          end.notes,
		ClosedThrough:  closed,
		Final:          final,
	}), nil
}

// closeEquity fills the equity half of a position and the balance check.
func closeEquity(bs *financeifacev1.BalanceSheet, retained, current int64) {
	bs.RetainedEarnings = retained
	bs.CurrentProfit = current
	bs.TotalEquity = bs.Capital - bs.Drawings + retained + current
	bs.TotalLiabilitiesEquity = bs.TotalLiabilities + bs.TotalEquity
	bs.Balanced = bs.TotalAssets == bs.TotalLiabilitiesEquity
}
