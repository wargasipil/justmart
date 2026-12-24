package manualshots

import (
	"path/filepath"
	"runtime"
	"strings"
	"testing"
)

func repoRoot(t *testing.T) string {
	t.Helper()
	_, file, _, _ := runtime.Caller(0)
	return filepath.Clean(filepath.Join(filepath.Dir(file), "..", "..", "..", ".."))
}

// Every screenshot a manual page names is one `justdev manual-shots` takes
// (so a page never waits for a hand-made image), and every shot is used.
//
// acceptance: MAN-8
func TestShotsCoverEveryPage(t *testing.T) {
	used, err := PageShots(repoRoot(t))
	if err != nil {
		t.Fatal(err)
	}
	if len(used) == 0 {
		t.Fatal("no <Shot> in user_manual/src/pages: the starter pages name some")
	}
	known := map[string]bool{}
	for _, s := range Shots {
		if known[s.Name] {
			t.Fatalf("shot %q listed twice", s.Name)
		}
		known[s.Name] = true
		if s.Ready == "" || (s.Path == "" && s.Prepare == nil) {
			t.Fatalf("shot %q: no Ready selector or Path", s.Name)
		}
	}
	for _, n := range used {
		if !known[n] {
			t.Errorf("a manual page uses <Shot name=%q /> but manual-shots does not take it: add it to Shots", n)
		}
	}
	inUse := map[string]bool{}
	for _, n := range used {
		inUse[n] = true
	}
	for _, s := range Shots {
		if !inUse[s.Name] {
			t.Errorf("shot %q is taken but no page uses it", s.Name)
		}
	}
}

// The files land where the manual's <Shot> reads them, WebP per width.
//
// acceptance: MAN-8
func TestShotFileAndSelect(t *testing.T) {
	got := filepath.ToSlash(ShotFile("/repo", "pharmacy", "kasir-bayar", 390))
	if got != "/repo/user_manual/public/shots/pharmacy/kasir-bayar-390.webp" {
		t.Fatalf("ShotFile = %s", got)
	}
	if len(Widths) != 2 || Widths[0] != 1280 || Widths[1] != 390 {
		t.Fatalf("Widths = %v", Widths)
	}
	sel, err := Select([]string{"masuk", " kasir-bayar"})
	if err != nil || len(sel) != 2 || sel[1].Name != "kasir-bayar" {
		t.Fatalf("Select: %v %v", sel, err)
	}
	if _, err := Select([]string{"tidak-ada"}); err == nil || !strings.Contains(err.Error(), "tidak-ada") {
		t.Fatalf("an unknown shot must be refused: %v", err)
	}
}
