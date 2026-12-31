package browser

import (
	"context"
	"strings"
	"testing"

	"connectrpc.com/connect"
	"github.com/wargasipil/san_e2e"

	inventoryv1 "github.com/justmart/backend/gen/inventory_iface/v1"
)

// Card P9 (v2.1.2, a client's report "category show 2 Times"): the Kategori
// list drew every group twice, as the heading and again as the first choice
// under it, and each sub-category repeated the heading ("Obat keras ›
// Antibiotik" under "Obat keras"). Under a heading a choice never repeats the
// heading: the group itself reads "<group> (seluruh grup)" in the form and
// "<group> (semua)" in the filter, a sub-category its own name; the closed
// field still names the whole path.

// chcTree makes a group with two sub-categories and a group with none.
func chcTree(t *testing.T, s *Shop, m string) (keras, antibiotik, antivirus, vitamin string) {
	t.Helper()
	cats := retCategories(s)
	mk := func(name, parent string) string {
		return rpc(cats.CreateCategory(context.Background(), connect.NewRequest(&inventoryv1.CreateCategoryRequest{
			Name: name, ParentId: parent,
		}))).Must(t, "CreateCategory").GetCategory().GetId()
	}
	kerasID := mk("Obat keras "+m, "")
	mk("Antibiotik "+m, kerasID)
	mk("Antivirus "+m, kerasID)
	mk("Vitamin "+m, "")
	return "Obat keras " + m, "Antibiotik " + m, "Antivirus " + m, "Vitamin " + m
}

type chcList struct {
	Options  []string
	Headings []string
}

// chcOpenList reads the open menu: every choice's text and every heading.
func chcOpenList(p *san_e2e.Page) chcList {
	var l chcList
	p.Evaluate(`(() => {
		const lb = [...document.querySelectorAll('[role="listbox"]')].find((e) => e.offsetParent);
		if (!lb) return {Options: [], Headings: []};
		const txt = (e) => e.textContent.trim();
		return {
			Options: [...lb.querySelectorAll('[role="option"]')].map(txt),
			Headings: [...lb.querySelectorAll('[data-part="item-group-label"]')].map(txt),
		};
	})()`, &l)
	return l
}

// chcCheckList fails t unless each group shows once as a heading and once as
// a choice (in `whole`), and each sub-category by its own name only.
func chcCheckList(t *testing.T, where string, l chcList, whole func(string) string, groups []string, subs []string) {
	t.Helper()
	count := func(list []string, s string, exact bool) int {
		n := 0
		for _, x := range list {
			if (exact && x == s) || (!exact && strings.Contains(x, s)) {
				n++
			}
		}
		return n
	}
	for _, g := range groups {
		if count(l.Headings, g, true) != 1 {
			t.Errorf("%s: heading %q shown %d times, want 1 (headings %q)", where, g, count(l.Headings, g, true), l.Headings)
		}
		if count(l.Options, g, false) != 1 || count(l.Options, whole(g), true) != 1 {
			t.Errorf("%s: group %q must be one choice %q (choices %q)", where, g, whole(g), l.Options)
		}
	}
	for _, s := range subs {
		if count(l.Options, s, true) != 1 || count(l.Options, s, false) != 1 {
			t.Errorf("%s: sub-category %q must show by its own name once (choices %q)", where, s, l.Options)
		}
	}
}

// acceptance: CHOICE-8
func TestV2ChoiceSelect_ProductFormCategories(t *testing.T) {
	t.Parallel()
	s := NewShop(t, V2())
	m := marker()
	keras, antibiotik, antivirus, vitamin := chcTree(t, s, m)
	whole := func(g string) string { return g + " (seluruh grup)" }

	pages := map[bool]*san_e2e.Page{false: s.OwnerPage(t), true: s.OwnerPage(t, Phone())}
	for _, phone := range []bool{false, true} {
		p := pages[phone]
		size := "1280"
		if phone {
			size = "390"
		}
		p.Goto("/products/new")
		cat := p.Role("combobox", "/^Kategori/")
		cat.ScrollIntoView()
		cat.Click()
		san_e2e.Expect(p.Role("option", "/^"+vitamin+"/")).ToBeVisible()
		selPause(p)
		stinShot(p, "choice-category-form-open-"+size)
		chcCheckList(t, "form "+size, chcOpenList(p), whole, []string{keras, vitamin}, []string{antibiotik, antivirus})
		if phone {
			NoSideScroll(t, p)
		}
		p.Press("Escape")
	}
	if t.Failed() {
		return
	}

	for _, phone := range []bool{false, true} {
		p := pages[phone]
		cat := p.Role("combobox", "/^Kategori/")
		// The closed field names the whole path for a sub-category and the
		// plain name for a group.
		cat.Click()
		p.Role("option", antibiotik).Click()
		san_e2e.Expect(cat).ToHaveText(keras + " › " + antibiotik)
		cat.Click()
		p.Role("option", whole(vitamin)).Click()
		san_e2e.Expect(cat).ToHaveText(vitamin)
	}
}

// acceptance: CHOICE-9
func TestV2ChoiceSelect_ProductFilterCategories(t *testing.T) {
	t.Parallel()
	s := NewShop(t, V2())
	m := marker()
	keras, antibiotik, antivirus, vitamin := chcTree(t, s, m)
	whole := func(g string) string { return g + " (semua)" }

	// Desktop: the Filter popover.
	p := s.OwnerPage(t)
	p.Goto("/products")
	p.TestID("filter").Click()
	trig := p.CSS("#prod-filter-category")
	trig.Click()
	san_e2e.Expect(p.Role("option", whole(vitamin))).ToBeVisible()
	selPause(p)
	stinShot(p, "choice-category-filter-open-1280")
	chcCheckList(t, "filter 1280", chcOpenList(p), whole, []string{keras, vitamin}, []string{antibiotik, antivirus})
	if !t.Failed() {
		p.Role("option", antivirus).Click()
		san_e2e.Expect(trig).ToHaveText(keras + " › " + antivirus)
	}

	// Phone: the filter sheet.
	ph := s.OwnerPage(t, Phone())
	ph.Goto("/products")
	ph.TestID("filter-sheet-button").Click()
	st := ph.TestID("sheet-category-trigger")
	st.Click()
	san_e2e.Expect(ph.Role("option", whole(keras))).ToBeVisible()
	selPause(ph)
	stinShot(ph, "choice-category-filter-open-390")
	chcCheckList(t, "filter 390", chcOpenList(ph), whole, []string{keras, vitamin}, []string{antibiotik, antivirus})
	NoSideScroll(t, ph)
	if t.Failed() {
		return
	}
	ph.Role("option", antibiotik).Click()
	san_e2e.Expect(st).ToHaveText(keras + " › " + antibiotik)
}
