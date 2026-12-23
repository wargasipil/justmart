package browser

import (
	"fmt"
	"testing"

	"github.com/wargasipil/san_e2e"
)

// Helpers for the frontend_v2 screens (NewShop(t, V2())). Its pages open in
// Indonesian, so the literals in those tests are the shop's own words (the
// same words the acceptance rows use).

// choose picks the choice labelled text in a ChoiceSelect (frontend_v2's
// Chakra Select; root = the element with its testId): it opens the menu with
// the trigger and clicks the option. The menu renders inside the root.
func choose(root san_e2e.Locator, text string) {
	root.Page().T().Helper()
	trigger := root.CSS(`[data-part="trigger"]`)
	trigger.ScrollIntoView() // centred: a sticky save bar never covers it
	trigger.Click()
	root.Role("option", text).Click()
	san_e2e.Expect(root.Role("listbox", "")).ToBeHidden()
}

// chooseValue picks a ChoiceSelect choice by its value (the option's
// data-value), for ids and enum names that have no stable label.
func chooseValue(root san_e2e.Locator, value string) {
	root.Page().T().Helper()
	trigger := root.CSS(`[data-part="trigger"]`)
	trigger.ScrollIntoView() // centred: a sticky save bar never covers it
	trigger.Click()
	root.CSS(`[role="option"][data-value="` + value + `"]`).Click()
	san_e2e.Expect(root.Role("listbox", "")).ToBeHidden()
}

// chooseNamed picks text in the ChoiceSelect named name (its Field label or
// aria-label) inside scope.
func chooseNamed(scope san_e2e.Locator, name, text string) {
	scope.Page().T().Helper()
	trigger := scope.Role("combobox", name)
	trigger.ScrollIntoView()
	trigger.Click()
	scope.Role("option", text).Click()
}

// NoSideScroll fails t when the page scrolls sideways (the phone rule: at 390 px
// the document is never wider than the viewport).
func NoSideScroll(t *testing.T, p *san_e2e.Page) {
	t.Helper()
	var r struct{ Scroll, Inner int }
	p.Evaluate(`(() => ({Scroll: document.documentElement.scrollWidth, Inner: window.innerWidth}))()`, &r)
	if r.Scroll > r.Inner {
		t.Fatalf("the page scrolls sideways at %d px: document is %d px wide (%s)", r.Inner, r.Scroll, p.URL())
	}
}

// rp formats whole rupiah the way the id locale prints them ("1.250.000"), as
// a regular expression that also accepts the en grouping ("1,250,000").
func rp(n int64) string {
	s := fmt.Sprintf("%d", n)
	if n < 0 {
		s = s[1:]
	}
	out := ""
	for i, c := range s {
		if i > 0 && (len(s)-i)%3 == 0 {
			out += "[.,]"
		}
		out += string(c)
	}
	return out
}
