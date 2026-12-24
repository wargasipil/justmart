package manualshots

import (
	"encoding/json"
	"os"
	"path/filepath"
	"regexp"
	"testing"
)

// A shot limited to some shop types (Resep: a pharmacy) is taken only there,
// and every shot the toko build shows is taken in a retail shop, so the toko
// build never misses a pharmacy-only image or carries one.
//
// acceptance: MAN-13
func TestShotTypesMatchTheBuilds(t *testing.T) {
	repo := repoRoot(t)
	byName := map[string]Shot{}
	for _, s := range Shots {
		byName[s.Name] = s
	}
	if s := byName["resep-baru"]; s.ForType("retail") || !s.ForType("pharmacy") {
		t.Fatalf("resep-baru must be a pharmacy-only shot: %v", s.Types)
	}
	if s := byName["kasir-bayar"]; !s.ForType("retail") || !s.ForType("pharmacy") {
		t.Fatalf("kasir-bayar must be taken in every shop: %v", s.Types)
	}

	// The toko build's text: pages not limited to a pharmacy, minus their
	// <Only type="pharmacy"> blocks.
	var catalog struct {
		Pages []struct {
			Slug  string   `json:"slug"`
			Types []string `json:"types"`
		} `json:"pages"`
	}
	b, err := os.ReadFile(filepath.Join(repo, "user_manual", "src", "manual.json"))
	if err != nil {
		t.Fatal(err)
	}
	if err := json.Unmarshal(b, &catalog); err != nil {
		t.Fatal(err)
	}
	pharmacyOnly := regexp.MustCompile(`(?s)<Only\s+type="pharmacy">.*?</Only>`)
	for _, p := range catalog.Pages {
		retail := len(p.Types) == 0
		for _, typ := range p.Types {
			retail = retail || typ == "retail"
		}
		if !retail {
			continue
		}
		src, err := os.ReadFile(filepath.Join(repo, "user_manual", "src", "pages", p.Slug+".mdx"))
		if err != nil {
			t.Fatal(err)
		}
		toko := pharmacyOnly.ReplaceAll(src, nil)
		for _, m := range shotRE.FindAllSubmatch(toko, -1) {
			name := string(m[1])
			if s, ok := byName[name]; ok && !s.ForType("retail") {
				t.Errorf("%s.mdx shows %q in the toko build, but the shot is taken only for %v", p.Slug, name, s.Types)
			}
		}
	}
}
