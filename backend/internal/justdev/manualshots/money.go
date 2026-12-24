package manualshots

import (
	"context"
	"errors"
	"fmt"
	"net/http"
	"sync"
	"time"

	"connectrpc.com/connect"
	"github.com/chromedp/chromedp"

	financev1 "github.com/justmart/backend/gen/finance_iface/v1"
	"github.com/justmart/backend/gen/finance_iface/v1/financeifacev1connect"
)

// moneyShots are the screens of the money pages (card UM3): Kas & bank, Laporan keuangan (incl. Aset tetap, Pajak).
// Order matters a little: the Aset tetap shot adds two assets (one paid from
// Bank BCA) and the Pajak shot switches PPh Final on, both after the Kas &
// bank and Laba rugi shots.
var moneyShots = []Shot{
	{
		Name: "kas-daftar", Path: "/cash-bank", Ready: `main`,
		Steps: func(*Shop, bool) []chromedp.Action[chromedp.Void] {
			return []chromedp.Action[chromedp.Void]{
				waitJS(`document.querySelector('main').innerText.includes('Bank BCA') && document.querySelector('main').innerText.includes('QRIS')`),
			}
		},
	},
	{
		Name: "kas-akun-penjualan", Path: "/cash-bank", Ready: `main`,
		Steps: func(_ *Shop, phone bool) []chromedp.Action[chromedp.Void] {
			more := "page-more"
			if phone {
				more = "top-more"
			}
			return []chromedp.Action[chromedp.Void]{
				waitJS(`document.querySelector('main').innerText.includes('Bank BCA')`),
				clickJS(`[...document.querySelectorAll('[data-testid="` + more + `"]')].find(b => b.getClientRects().length)`),
				clickJS(`[...document.querySelectorAll('[data-testid="` + more + `-sales"]')].find(m => m.getClientRects().length)`),
				waitJS(`[...document.querySelectorAll('[role=dialog]')].some(d => d.innerText.toLowerCase().includes('penjualan non-tunai'))`),
				pause(300 * time.Millisecond),
			}
		},
	},
	{
		Name: "kas-mutasi", Ready: `main`,
		Prepare: func(s *Shop, ctx context.Context) (map[string]string, error) {
			id, err := finAccount(ctx, s, "Bank BCA", financev1.AccountType_ACCOUNT_TYPE_BANK)
			if err != nil {
				return nil, err
			}
			s.Open("/cash-bank/" + id + "?tab=statement")
			return nil, nil
		},
		Steps: func(*Shop, bool) []chromedp.Action[chromedp.Void] {
			return []chromedp.Action[chromedp.Void]{
				waitJS(`document.querySelector('[data-testid="txn-who"], [data-testid="txn-who-phone"]') || document.querySelector('main').innerText.includes('Tidak ada mutasi')`),
			}
		},
	},
	{
		Name: "kas-catat", Ready: `main`,
		Prepare: func(s *Shop, ctx context.Context) (map[string]string, error) {
			id, err := finAccount(ctx, s, "Kas Toko", financev1.AccountType_ACCOUNT_TYPE_CASH)
			if err != nil {
				return nil, err
			}
			s.Open("/cash-bank/" + id)
			return nil, nil
		},
		Steps: func(*Shop, bool) []chromedp.Action[chromedp.Void] {
			return []chromedp.Action[chromedp.Void]{
				clickJS(`[...document.querySelectorAll('[data-testid$="-main-action"]')].find(b => b.getClientRects().length)`),
				waitJS(`[...document.querySelectorAll('[role=dialog], [role=alertdialog]')].some(d => d.textContent.includes('Catat transaksi'))`),
				pause(300 * time.Millisecond),
			}
		},
	},
	{
		Name: "laporan-laba-rugi", Path: "/reports/profit-loss", Ready: `[data-testid="statement-notes"]`,
		Steps: func(*Shop, bool) []chromedp.Action[chromedp.Void] {
			return []chromedp.Action[chromedp.Void]{waitJS(`document.querySelector('main').innerText.toUpperCase().includes('LABA (RUGI) BERSIH')`)}
		},
	},
	{
		Name: "laporan-aset-tetap", Path: "/reports/fixed-assets", Ready: `main`,
		Prepare: func(s *Shop, ctx context.Context) (map[string]string, error) { return nil, finAssets(ctx, s) },
		Steps: func(*Shop, bool) []chromedp.Action[chromedp.Void] {
			return []chromedp.Action[chromedp.Void]{waitJS(`document.querySelector('main').innerText.includes('Etalase kaca')`)}
		},
	},
	{
		Name: "laporan-pajak", Path: "/reports/tax", Ready: `[data-testid="tax-year"]`,
		Prepare: func(s *Shop, ctx context.Context) (map[string]string, error) { return nil, finTaxOn(ctx, s) },
		Steps: func(*Shop, bool) []chromedp.Action[chromedp.Void] {
			return []chromedp.Action[chromedp.Void]{waitJS(`document.querySelector('main').innerText.toLowerCase().includes('total pph')`)}
		},
	},
}

// finDone remembers what the money shots already made in a shop (Prepare
// runs once per width in the same shop).
var (
	finMu   sync.Mutex
	finDone = map[*Shop]map[string]bool{}
)

func finOnce(s *Shop, key string) bool {
	finMu.Lock()
	defer finMu.Unlock()
	return finDone[s][key]
}

func finMark(s *Shop, key string) {
	finMu.Lock()
	defer finMu.Unlock()
	if finDone[s] == nil {
		finDone[s] = map[string]bool{}
	}
	finDone[s][key] = true
}

func finClient(s *Shop) financeifacev1connect.FinanceServiceClient {
	return financeifacev1connect.NewFinanceServiceClient(http.DefaultClient, s.URL+"/api", connect.WithInterceptors(s.headers()))
}

func finStatements(s *Shop) financeifacev1connect.FinancialStatementServiceClient {
	return financeifacev1connect.NewFinancialStatementServiceClient(http.DefaultClient, s.URL+"/api", connect.WithInterceptors(s.headers()))
}

// finAccount is the demo shop's money account of that name, else its first
// account of that type, else its first account.
func finAccount(ctx context.Context, s *Shop, name string, typ financev1.AccountType) (string, error) {
	res, err := finClient(s).ListAccounts(ctx, connect.NewRequest(&financev1.ListAccountsRequest{Limit: 100}))
	if err != nil {
		return "", fmt.Errorf("ListAccounts: %w", err)
	}
	accounts := res.Msg.GetAccounts()
	for _, a := range accounts {
		if a.GetName() == name {
			return a.GetId(), nil
		}
	}
	for _, a := range accounts {
		if a.GetType() == typ {
			return a.GetId(), nil
		}
	}
	if len(accounts) > 0 {
		return accounts[0].GetId(), nil
	}
	return "", errors.New("the demo shop has no Kas & bank account")
}

// finAssets puts two fixed assets on the register (once per shop): a glass
// display case paid from the bank three months ago, and a till computer the
// owner paid for last month.
func finAssets(ctx context.Context, s *Shop) error {
	if finOnce(s, "assets") {
		return nil
	}
	fin := finClient(s)
	have, err := fin.ListFixedAssets(ctx, connect.NewRequest(&financev1.ListFixedAssetsRequest{Limit: 10, IncludeDisposed: true}))
	if err != nil {
		return fmt.Errorf("ListFixedAssets: %w", err)
	}
	if len(have.Msg.GetAssets()) == 0 {
		bank, err := finAccount(ctx, s, "Bank BCA", financev1.AccountType_ACCOUNT_TYPE_BANK)
		if err != nil {
			return err
		}
		now := time.Now()
		first := time.Date(now.Year(), now.Month(), 1, 0, 0, 0, 0, time.Local)
		for _, a := range []*financev1.CreateFixedAssetRequest{
			{
				Name: "Etalase kaca", Category: "Peralatan", PurchaseDate: first.AddDate(0, -3, 4).Format("2006-01-02"),
				Cost: 4_800_000, UsefulLifeMonths: 48, AccountId: bank, Note: "Etalase depan kasir",
			},
			{
				Name: "Komputer kasir", Category: "Peralatan", PurchaseDate: first.AddDate(0, -1, 9).Format("2006-01-02"),
				Cost: 7_200_000, UsefulLifeMonths: 48, ResidualValue: 1_200_000,
			},
		} {
			if _, err := fin.CreateFixedAsset(ctx, connect.NewRequest(a)); err != nil {
				return fmt.Errorf("CreateFixedAsset %s: %w", a.GetName(), err)
			}
		}
	}
	finMark(s, "assets")
	return nil
}

// finTaxOn switches PPh Final UMKM on (0,5%, from two months ago, no
// tax-free turnover so the small demo shop's months owe something), keeping
// the rest of the statement settings.
func finTaxOn(ctx context.Context, s *Shop) error {
	if finOnce(s, "tax") {
		return nil
	}
	st := finStatements(s)
	cur, err := st.GetStatementSettings(ctx, connect.NewRequest(&financev1.GetStatementSettingsRequest{}))
	if err != nil {
		return fmt.Errorf("GetStatementSettings: %w", err)
	}
	set := cur.Msg.GetSettings()
	if set == nil {
		set = &financev1.StatementSettings{}
	}
	if !set.GetPphFinalEnabled() {
		now := time.Now()
		start := time.Date(now.Year(), now.Month(), 1, 0, 0, 0, 0, time.Local).AddDate(0, -2, 0)
		set.PphFinalEnabled = true
		set.PphFinalRateBp = 50
		set.PphFinalStartMonth = start.Format("2006-01")
		set.PphFinalFreeTurnover = 0
		if _, err := st.SetStatementSettings(ctx, connect.NewRequest(&financev1.SetStatementSettingsRequest{Settings: set})); err != nil {
			return fmt.Errorf("SetStatementSettings: %w", err)
		}
	}
	finMark(s, "tax")
	return nil
}
