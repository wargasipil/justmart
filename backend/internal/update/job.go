package update

import (
	"context"
	"log/slog"
	"os"
	"path/filepath"
	"sync"
	"time"
)

// DownloadState is where the one background update download stands.
type DownloadState int

const (
	StateIdle        DownloadState = iota // nothing started since the server started
	StateDownloading                      // bytes are coming in (or a retry is waiting)
	StateVerifying                        // the zip is in, its sha256 is being checked
	StateStaged                           // justmart.exe.new is ready; restart to install
	StateFailed                           // see Progress.Reason
)

// Progress is a snapshot of the background download, read by CheckUpdate /
// ApplyUpdate so the screen can draw a progress bar (v2.0.2, card P5).
type Progress struct {
	State   DownloadState
	Version string // the release being downloaded / staged
	Done    int64  // bytes of the zip received
	Total   int64  // its size (0 = unknown yet)
	Attempt int    // 1 = first try, 2..3 = retries
	Reason  DownloadReason
	Err     string // the failure for the log line, never shown raw
}

// Downloader runs at most ONE update download at a time, detached from the
// request that started it: closing the tab, a phone going to sleep or the
// tunnel's request limit no longer cancels the download. A second Start while
// one runs joins it.
type Downloader struct {
	// Options are passed to ApplyWith (Progress / OnAttempt / Verifying are
	// set by the Downloader itself). Tests shorten the timeouts here.
	Options DownloadOptions

	mu   sync.Mutex
	p    Progress
	done chan struct{} // closed when the current job ends; nil before the first
}

// Snapshot returns the current progress.
func (d *Downloader) Snapshot() Progress {
	d.mu.Lock()
	defer d.mu.Unlock()
	return d.p
}

// Wait returns a channel that closes when the current job ends (nil before
// the first job).
func (d *Downloader) Wait() <-chan struct{} {
	d.mu.Lock()
	defer d.mu.Unlock()
	return d.done
}

// Start begins downloading info into exeDir in the background unless a
// download is already running (it is joined, whatever version it fetches) or
// this version is already staged there. onStaged runs in the job after a
// successful stage (e.g. to record the rollback version). The returned channel
// closes when the job (started or joined) ends.
func (d *Downloader) Start(info Info, exeDir string, onStaged func()) (Progress, <-chan struct{}) {
	d.mu.Lock()
	defer d.mu.Unlock()
	if d.done != nil && (d.p.State == StateDownloading || d.p.State == StateVerifying) {
		return d.p, d.done
	}
	if d.p.State == StateStaged && d.p.Version == info.Latest {
		if _, err := os.Stat(filepath.Join(exeDir, StagedName)); err == nil {
			return d.p, d.done
		}
	}
	d.p = Progress{State: StateDownloading, Version: info.Latest, Attempt: 1}
	done := make(chan struct{})
	d.done = done

	opts := d.Options
	opts.Progress = func(got, total int64) {
		d.mu.Lock()
		d.p.Done, d.p.Total = got, total
		d.mu.Unlock()
	}
	opts.OnAttempt = func(a int) {
		d.mu.Lock()
		d.p.Attempt = a
		d.mu.Unlock()
	}
	opts.Verifying = func() {
		d.mu.Lock()
		d.p.State = StateVerifying
		d.mu.Unlock()
	}
	go func() {
		defer close(done)
		began := time.Now()
		_, err := ApplyWith(context.Background(), info, exeDir, opts)
		if err == nil && onStaged != nil {
			onStaged()
		}
		d.mu.Lock()
		defer d.mu.Unlock()
		if err != nil {
			d.p.State = StateFailed
			d.p.Reason = DownloadReasonOf(err)
			d.p.Err = err.Error()
			slog.Warn("update: download failed", "version", info.Latest, "reason", d.p.Reason.String(),
				"bytes", d.p.Done, "seconds", time.Since(began).Round(100*time.Millisecond).Seconds(), "error", err)
			return
		}
		d.p.State = StateStaged
		d.p.Reason = DownloadOK
		if d.p.Total > 0 {
			d.p.Done = d.p.Total
		}
	}()
	return d.p, done
}
