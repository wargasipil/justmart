package winicon_test

import (
	"bytes"
	"debug/pe"
	"os"
	"os/exec"
	"path/filepath"
	"testing"

	"github.com/justmart/backend/internal/winicon"
)

// wantSizes is the .ico branding/make-icons.mjs writes: the SMALL drawing at
// 16-32 px, the FULL one from 48 px.
var wantSizes = []int{16, 24, 32, 48, 64, 128, 256}

func sizes(fr []winicon.Frame) []int {
	out := make([]int, len(fr))
	for i, f := range fr {
		out[i] = f.Size
	}
	return out
}

func readFile(t *testing.T, path string) []byte {
	t.Helper()
	b, err := os.ReadFile(path)
	if err != nil {
		t.Fatal(err)
	}
	return b
}

// icoFrames is the committed branding/justmart.ico: what every program must carry.
func icoFrames(t *testing.T) []winicon.Frame {
	t.Helper()
	fr, err := winicon.ReadICO(readFile(t, filepath.Join("..", "..", "..", "branding", "justmart.ico")))
	if err != nil {
		t.Fatal(err)
	}
	return fr
}

func sameFrames(t *testing.T, what string, got, want []winicon.Frame) {
	t.Helper()
	if len(got) != len(want) {
		t.Fatalf("%s: %d frames %v, want %d %v", what, len(got), sizes(got), len(want), sizes(want))
	}
	// go-winres stores the frames largest first; compare by size.
	bySize := map[int][]byte{}
	for _, f := range got {
		bySize[f.Size] = f.Data
	}
	for _, w := range want {
		if !bytes.Equal(bySize[w.Size], w.Data) {
			t.Fatalf("%s: the %d px frame differs from branding/justmart.ico: run `make icons`", what, w.Size)
		}
	}
}

// acceptance: BRAND-4
func TestIcoHasEverySize(t *testing.T) {
	fr := icoFrames(t)
	got := sizes(fr)
	if len(got) != len(wantSizes) {
		t.Fatalf("justmart.ico sizes %v, want %v", got, wantSizes)
	}
	for i, s := range wantSizes {
		if got[i] != s {
			t.Fatalf("justmart.ico sizes %v, want %v", got, wantSizes)
		}
		if !winicon.IsPNG(fr[i].Data) {
			t.Fatalf("frame %d px is not a PNG", s)
		}
	}
}

// The .syso the linker takes into justmart.exe and the connector holds exactly
// the committed .ico (a changed drawing with a stale .syso fails here).
//
// acceptance: BRAND-5
func TestSysoCarriesTheIcon(t *testing.T) {
	want := icoFrames(t)
	for _, app := range []string{"server", "connector"} {
		syso := filepath.Join("..", "..", "cmd", app, "rsrc_windows_amd64.syso")
		got, err := winicon.Read(bytes.NewReader(readFile(t, syso)))
		if err != nil {
			t.Fatalf("%s: %v", syso, err)
		}
		sameFrames(t, syso, got, want)
	}
}

// buildWindows builds one cmd for Windows amd64 into a temp dir.
func buildWindows(t *testing.T, app string) string {
	t.Helper()
	out := filepath.Join(t.TempDir(), app+".exe")
	cmd := exec.Command("go", "build", "-ldflags", "-s -w", "-o", out, "./cmd/"+app)
	cmd.Dir = filepath.Join("..", "..")
	cmd.Env = append(os.Environ(), "GOOS=windows", "GOARCH=amd64", "CGO_ENABLED=0")
	if b, err := cmd.CombinedOutput(); err != nil {
		t.Fatalf("go build ./cmd/%s: %v\n%s", app, err, b)
	}
	return out
}

func exeFrames(t *testing.T, exe string) []winicon.Frame {
	t.Helper()
	f, err := os.Open(exe)
	if err != nil {
		t.Fatal(err)
	}
	defer f.Close()
	if p, err := pe.NewFile(f); err != nil || p.OptionalHeader == nil {
		t.Fatalf("%s is not a PE image: %v", exe, err)
	}
	fr, err := winicon.Read(f)
	if err != nil {
		t.Fatalf("%s: %v", exe, err)
	}
	return fr
}

// The linked programs, built the way every Windows build path builds them
// (GOOS=windows go build ./cmd/<app>), carry the icon: Explorer, the taskbar,
// the installer's shortcuts and Apps & features all show it.
//
// acceptance: BRAND-6
func TestBuiltProgramsCarryTheIcon(t *testing.T) {
	want := icoFrames(t)
	sameFrames(t, "justmart-connector.exe", exeFrames(t, buildWindows(t, "connector")), want)
	if testing.Short() {
		t.Skip("-short: justmart.exe itself is not built")
	}
	sameFrames(t, "justmart.exe", exeFrames(t, buildWindows(t, "server")), want)
}

// A Linux build (the Docker image) ignores the Windows-only .syso.
func TestLinuxBuildIgnoresTheSyso(t *testing.T) {
	if testing.Short() {
		t.Skip("-short")
	}
	out := filepath.Join(t.TempDir(), "connector")
	cmd := exec.Command("go", "build", "-o", out, "./cmd/connector")
	cmd.Dir = filepath.Join("..", "..")
	cmd.Env = append(os.Environ(), "GOOS=linux", "GOARCH=amd64", "CGO_ENABLED=0")
	if b, err := cmd.CombinedOutput(); err != nil {
		t.Fatalf("linux build: %v\n%s", err, b)
	}
}
