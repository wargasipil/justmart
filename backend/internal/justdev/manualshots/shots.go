// Package manualshots takes the user manual's screenshots from the real app
// (`justdev manual-shots`): a fresh demo shop per type (justdev seed, small),
// the real server graph serving frontend_v2's build, and the named screens
// opened in a headless Chrome (san_e2e's, driven with chromedp) at 1280 and
// 390 px. Each shot is saved as WebP into
// user_manual/public/shots/<type>/<name>-<width>.webp, the names the MDX pages
// use (<Shot name="kasir-bayar" />). Never hand-made images.
package manualshots

import (
	"context"
	"fmt"
	"os"
	"path/filepath"
	"regexp"
	"sort"
	"strings"
	"time"

	"github.com/chromedp/cdproto/runtime"
	"github.com/chromedp/chromedp"
)

// Widths are the two shots of every screen: desktop and phone.
var Widths = []int{1280, 390}

// Types are the shops the manual has a build for (pharmacy -> /manual/apotek,
// retail -> /manual/toko).
var Types = []string{"pharmacy", "retail"}

// Shot is one named screen of the manual.
type Shot struct {
	Name string
	// Path is the app URL to open ("" = the one Prepare chose with
	// Shop.Open).
	Path string
	// Types limits the shot to some shop types (nil = every type): a
	// pharmacy-only screen (Resep) is not taken in a retail shop.
	Types []string
	// SignedOut opens the page without a session (the sign-in page).
	SignedOut bool
	// Ready is the selector that says the screen is there.
	Ready string
	// Prepare makes what the screen needs over the API (a cart) and returns
	// extra localStorage for the page.
	Prepare func(s *Shop, ctx context.Context) (map[string]string, error)
	// Steps run after Ready (typing, clicks) for a phone or a desktop page;
	// the last one waits for what the shot shows.
	Steps func(s *Shop, phone bool) []chromedp.Action[chromedp.Void]
}

// Shots is every screenshot the manual uses, in the order they are taken.
// A page naming a shot that is not here fails TestShotsCoverEveryPage.
var Shots = concatShots(starterShots, salesShots, stockShots, purchaseShots, moneyShots, settingsShots)

// concatShots joins the per-area lists in order.
func concatShots(lists ...[]Shot) []Shot {
	var out []Shot
	for _, l := range lists {
		out = append(out, l...)
	}
	return out
}

// ForType says whether the shot is taken in a shop of this type.
func (s Shot) ForType(typ string) bool {
	if len(s.Types) == 0 {
		return true
	}
	for _, t := range s.Types {
		if t == typ {
			return true
		}
	}
	return false
}

// starterShots are the pages UM1 wrote (Mulai, Menjual di Kasir).
var starterShots = []Shot{
	{Name: "masuk", Path: "/login", SignedOut: true, Ready: `[data-testid="login-forgot"]`},
	{Name: "beranda", Path: "/", Ready: `main`},
	{
		Name: "kasir-cari", Path: "/pos", Ready: `[data-testid="pos-search"]`,
		Steps: func(s *Shop, _ bool) []chromedp.Action[chromedp.Void] {
			return []chromedp.Action[chromedp.Void]{
				chromedp.SendKeys(chromedp.CSS(`[data-testid="pos-search"]`), s.SearchWord),
				chromedp.WaitVisible(chromedp.CSS(`[data-testid="pos-results"] li`)),
			}
		},
	},
	{
		Name: "kasir-bayar", Path: "/pos", Ready: `[data-testid="pos-search"]`,
		Prepare: (*Shop).draftCart,
		Steps:   func(s *Shop, phone bool) []chromedp.Action[chromedp.Void] { return s.payActions(phone) },
	},
	{
		Name: "kasir-selesai", Path: "/pos", Ready: `[data-testid="pos-search"]`,
		Prepare: (*Shop).draftCart,
		Steps: func(s *Shop, phone bool) []chromedp.Action[chromedp.Void] {
			return append(s.payActions(phone),
				chromedp.Click(chromedp.CSS(`[data-testid="pos-finish"]`)),
				chromedp.WaitVisible(chromedp.CSS(`[data-testid="pos-done"]`)),
			)
		},
	},
}

// ShotFile is where a shot is saved, under the repo.
func ShotFile(repo, typ, name string, width int) string {
	return filepath.Join(repo, "user_manual", "public", "shots", typ, fmt.Sprintf("%s-%d.webp", name, width))
}

// shotRE finds <Shot name="..."> in an MDX page.
var shotRE = regexp.MustCompile(`<Shot\s+[^>]*name=["']([\w-]+)["']`)

// PageShots lists the shot names the manual's pages use (every build).
func PageShots(repo string) ([]string, error) {
	files, err := filepath.Glob(filepath.Join(repo, "user_manual", "src", "pages", "*.mdx"))
	if err != nil {
		return nil, err
	}
	seen := map[string]bool{}
	for _, f := range files {
		b, err := os.ReadFile(f)
		if err != nil {
			return nil, err
		}
		for _, m := range shotRE.FindAllSubmatch(b, -1) {
			seen[string(m[1])] = true
		}
	}
	out := make([]string, 0, len(seen))
	for n := range seen {
		out = append(out, n)
	}
	sort.Strings(out)
	return out, nil
}

// Select filters Shots by name ("" = all); an unknown name is an error.
func Select(only []string) ([]Shot, error) {
	if len(only) == 0 {
		return Shots, nil
	}
	var out []Shot
	for _, n := range only {
		n = strings.TrimSpace(n)
		found := false
		for _, s := range Shots {
			if s.Name == n {
				out = append(out, s)
				found = true
			}
		}
		if !found {
			return nil, fmt.Errorf("unknown shot %q", n)
		}
	}
	return out, nil
}

// settleJS waits until the page shows no spinner or skeleton for a moment,
// then finishes every running animation, so a shot never catches a dialog
// half-faded or a list still loading.
const settleJS = `new Promise((resolve) => {
  const busy = () => document.querySelector('.chakra-spinner, .chakra-skeleton, [aria-busy="true"], [data-loading]');
  let calm = 0, n = 0;
  const tick = () => {
    n++;
    calm = busy() ? 0 : calm + 1;
    if (calm >= 4 || n > 75) {
      document.fonts.ready.then(() => {
        for (const a of document.getAnimations()) { try { a.finish(); } catch (e) {} }
        requestAnimationFrame(() => requestAnimationFrame(() => resolve(true)));
      });
      return;
    }
    setTimeout(tick, 200);
  };
  tick();
})`

// noMotionJS turns animations and transitions off for the rest of the page's
// life (dialogs and menus then appear in their final state).
const noMotionJS = `(() => {
  const s = document.createElement('style');
  s.textContent = '*,*::before,*::after{animation-duration:0s!important;animation-delay:0s!important;transition-duration:0s!important;transition-delay:0s!important;caret-color:transparent!important}';
  document.head.appendChild(s);
  return true;
})()`

// settle runs settleJS (it returns a promise).
func settle() chromedp.Action[chromedp.Void] { return evalStep(settleJS) }

// evalStep runs a script as a step, waiting for the promise it returns.
func evalStep(js string) chromedp.Action[chromedp.Void] {
	return chromedp.Func(func(ctx context.Context, t *chromedp.Target) error {
		_, err := chromedp.Evaluate[bool](js, func(p *runtime.EvaluateParams) { p.AwaitPromise = ptr(true) })(ctx, t)
		return err
	})
}

func ptr[T any](v T) *T { return &v }

// pause is a short wait for a re-render after typing.
func pause(d time.Duration) chromedp.Action[chromedp.Void] { return chromedp.Sleep(d) }
