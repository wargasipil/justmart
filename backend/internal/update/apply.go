package update

import (
	"archive/zip"
	"context"
	"crypto/sha256"
	"encoding/hex"
	"errors"
	"fmt"
	"io"
	"log/slog"
	"net/http"
	"os"
	"path/filepath"
	"strings"
	"sync"
	"time"
)

// StagedName is the filename a downloaded update is staged under, next to the
// running binary. The portable launcher swaps it over justmart.exe on next start
// (Windows can't overwrite a running exe). Exported so the caller can report it.
const StagedName = "justmart.exe.new"

// dirLocks serializes ApplyWith per staging folder, so two concurrent "Update
// now" clicks can't download into / clobber the same staging files, while
// two shops in one process (the browser e2e suite) do not wait on each
// other. In-process is enough (single-node). The settings service also runs
// one background Downloader job at a time.
var dirLocks sync.Map // cleaned exeDir -> *sync.Mutex

func lockDir(exeDir string) func() {
	m, _ := dirLocks.LoadOrStore(filepath.Clean(exeDir), &sync.Mutex{})
	mu := m.(*sync.Mutex)
	mu.Lock()
	return mu.Unlock
}

// Apply is ApplyWith with only an http.Client given (kept for callers and
// tests from before v2.0.2). client nil = NewDownloadClient(). Never pass the
// short API-check client: its overall Timeout covers the body.
func Apply(ctx context.Context, client *http.Client, info Info, exeDir string) (string, error) {
	return ApplyWith(ctx, info, exeDir, DownloadOptions{Client: client})
}

// ApplyWith downloads info.AssetURL (the portable zip), verifies it against
// info.ChecksumURL (sha256), extracts justmart.exe, and stages it as
// <exeDir>/justmart.exe.new. It does NOT swap or restart — the launcher applies
// it on next start. Returns the staged version (info.Latest). OS-agnostic by
// design (the handler gates to Windows); unit tests drive it with a temp dir.
// A failure is a *DownloadError naming the reason; nothing unverified is ever
// staged.
func ApplyWith(ctx context.Context, info Info, exeDir string, opts DownloadOptions) (string, error) {
	if info.AssetURL == "" || info.ChecksumURL == "" {
		return "", dlErr(DownloadServer, errors.New("release has no portable download + checksum to apply"))
	}
	opts = opts.withDefaults()
	defer lockDir(exeDir)()

	ctx, cancel := context.WithTimeout(ctx, opts.MaxDuration)
	defer cancel()

	work := filepath.Join(exeDir, ".update")
	if err := os.MkdirAll(work, 0o755); err != nil {
		return "", dlErr(DownloadDisk, fmt.Errorf("create update dir (is the folder writable?): %w", err))
	}
	defer os.RemoveAll(work)

	began := time.Now()
	slog.Info("update: download started", "version", info.Latest, "url", info.AssetURL)
	zipPath := filepath.Join(work, "justmart.zip")
	if err := fetchResumable(ctx, opts, info.AssetURL, zipPath, opts.Progress, opts.OnAttempt); err != nil {
		return "", fmt.Errorf("download update: %w", err)
	}
	sumPath := filepath.Join(work, "justmart.zip.sha256")
	if err := fetchResumable(ctx, opts, info.ChecksumURL, sumPath, nil, nil); err != nil {
		return "", fmt.Errorf("download checksum: %w", err)
	}

	if opts.Verifying != nil {
		opts.Verifying()
	}
	if err := verifySHA256(zipPath, sumPath); err != nil {
		return "", dlErr(DownloadChecksum, err) // mismatch / unreadable — refuse to stage
	}

	staged := filepath.Join(exeDir, StagedName)
	if err := extractExe(zipPath, staged); err != nil {
		return "", err
	}
	slog.Info("update: download staged", "version", info.Latest, "bytes", fileSize(zipPath),
		"seconds", time.Since(began).Round(100*time.Millisecond).Seconds())
	return info.Latest, nil
}

// verifySHA256 hashes zipPath and compares it to the hex digest in sumPath (the
// file holds the lowercase hex, optionally followed by a filename — we take the
// first token). A mismatch returns an error so a corrupt/tampered download is
// never staged.
func verifySHA256(zipPath, sumPath string) error {
	raw, err := os.ReadFile(sumPath)
	if err != nil {
		return err
	}
	want := strings.ToLower(strings.TrimSpace(string(raw)))
	if i := strings.IndexAny(want, " \t"); i >= 0 {
		want = want[:i]
	}
	if len(want) != 64 {
		return fmt.Errorf("malformed checksum (%d chars)", len(want))
	}

	f, err := os.Open(zipPath)
	if err != nil {
		return err
	}
	defer f.Close()
	h := sha256.New()
	if _, err := io.Copy(h, f); err != nil {
		return err
	}
	got := hex.EncodeToString(h.Sum(nil))
	if got != want {
		return fmt.Errorf("checksum mismatch: got %s, want %s", got, want)
	}
	return nil
}

// extractExe writes the zip's justmart.exe entry to dest (atomically). The zip
// layout is justmart-portable-<ver>/justmart.exe. We match by entry name and
// write to a fixed dest (no entry-derived path → no zip-slip risk).
func extractExe(zipPath, dest string) error {
	r, err := zip.OpenReader(zipPath)
	if err != nil {
		return dlErr(DownloadServer, fmt.Errorf("open update zip: %w", err))
	}
	defer r.Close()

	for _, zf := range r.File {
		name := strings.ToLower(strings.ReplaceAll(zf.Name, "\\", "/"))
		if name == "justmart.exe" || strings.HasSuffix(name, "/justmart.exe") {
			rc, err := zf.Open()
			if err != nil {
				return dlErr(DownloadServer, err)
			}
			defer rc.Close()
			tmp := dest + ".part"
			out, err := os.Create(tmp)
			if err != nil {
				return dlErr(DownloadDisk, err)
			}
			if _, err := io.Copy(out, rc); err != nil { //nolint:gosec // size bounded by our own release zip
				out.Close()
				os.Remove(tmp)
				return dlErr(DownloadDisk, err)
			}
			if err := out.Close(); err != nil {
				os.Remove(tmp)
				return dlErr(DownloadDisk, err)
			}
			if err := os.Rename(tmp, dest); err != nil {
				return dlErr(DownloadDisk, err)
			}
			return nil
		}
	}
	return dlErr(DownloadServer, errors.New("justmart.exe not found in the update zip"))
}
