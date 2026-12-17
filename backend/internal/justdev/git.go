package justdev

import (
	"context"
	"errors"
	"fmt"
	"os"
	"path/filepath"
	"regexp"
	"sort"
	"strconv"
	"strings"
	"time"
)

// Git runs git against one repository. Every call goes through the Runner so a
// failure names its step and Ctrl+C stops the child.
type Git struct {
	Dir string
	R   *Runner
}

func (g Git) out(ctx context.Context, args ...string) (string, error) {
	s, err := g.R.Output(ctx, "git "+args[0], g.Dir, nil, "git", args...)
	return strings.TrimSpace(s), err
}

// Toplevel is the repository root that contains dir.
func Toplevel(ctx context.Context, r *Runner, dir string) (string, error) {
	s, err := r.Output(ctx, "git rev-parse --show-toplevel", dir, nil, "git", "rev-parse", "--show-toplevel")
	if err != nil {
		return "", fmt.Errorf("not inside a git repository (%s): %w", dir, err)
	}
	return filepath.FromSlash(strings.TrimSpace(s)), nil
}

// HasRemote reports whether the repository has a remote with that name.
func (g Git) HasRemote(ctx context.Context, name string) bool {
	s, err := g.out(ctx, "remote")
	if err != nil {
		return false
	}
	for _, l := range strings.Fields(s) {
		if l == name {
			return true
		}
	}
	return false
}

// Fetch brings origin's branches and tags up to date. It never touches the
// working tree, the index or the checked-out branch.
func (g Git) Fetch(ctx context.Context) error {
	_, err := g.out(ctx, "fetch", "origin", "--tags", "--quiet")
	return err
}

// ResolveRef turns a sha (full or short), tag, branch or origin/branch into a
// full commit sha. A name that only exists on origin (a branch with no local
// checkout) resolves to origin/<name>.
func (g Git) ResolveRef(ctx context.Context, ref string) (sha, resolvedAs string, err error) {
	ref = strings.TrimSpace(ref)
	if ref == "" {
		return "", "", errors.New("--commit is empty")
	}
	if strings.HasPrefix(ref, "-") {
		return "", "", fmt.Errorf("unknown ref %q: a ref cannot start with '-'", ref)
	}
	cands := []string{ref}
	if !strings.HasPrefix(ref, "origin/") {
		cands = append(cands, "origin/"+ref)
	}
	for _, c := range cands {
		s, err := g.out(ctx, "rev-parse", "--verify", "--quiet", "--end-of-options", c+"^{commit}")
		if err == nil && isSHA(s) {
			return s, c, nil
		}
		if ctx.Err() != nil {
			return "", "", ctx.Err()
		}
	}
	return "", "", fmt.Errorf("unknown ref %q: not a commit, tag or branch in this repository or on origin", ref)
}

var shaRE = regexp.MustCompile(`^[0-9a-f]{40}([0-9a-f]{24})?$`)

func isSHA(s string) bool { return shaRE.MatchString(s) }

// TagsAt lists the tags pointing exactly at sha.
func (g Git) TagsAt(ctx context.Context, sha string) ([]string, error) {
	s, err := g.out(ctx, "tag", "--points-at", sha)
	if err != nil {
		return nil, err
	}
	return strings.Fields(s), nil
}

// Short is the 7-character abbreviation used for output folder names and dev
// version labels (fixed length so a name never changes as the repo grows).
func Short(sha string) string {
	if len(sha) < 7 {
		return sha
	}
	return sha[:7]
}

// VersionFor is the label stamped into the binary and used in asset names, the
// way the release workflows compute it: an exact release tag vX.Y.Z becomes
// X.Y.Z (portable.yml strips the v, so the zip is justmart-portable-1.7.0.zip);
// any other tag is used as is; a commit with no tag is dev-<shortsha>, which the
// autoupdater never mistakes for a release (it does not parse as a version).
func VersionFor(sha string, tags []string) (version, tag string) {
	var vtags, other []string
	for _, t := range tags {
		if semverTag.MatchString(t) {
			vtags = append(vtags, t)
		} else {
			other = append(other, t)
		}
	}
	if len(vtags) > 0 {
		sort.Slice(vtags, func(i, j int) bool { return cmpSemver(vtags[i], vtags[j]) > 0 })
		return strings.TrimPrefix(vtags[0], "v"), vtags[0]
	}
	if len(other) > 0 {
		sort.Strings(other)
		return other[0], other[0]
	}
	return "dev-" + Short(sha), ""
}

var semverTag = regexp.MustCompile(`^v\d+(\.\d+)*$`)

func cmpSemver(a, b string) int {
	pa := strings.Split(strings.TrimPrefix(a, "v"), ".")
	pb := strings.Split(strings.TrimPrefix(b, "v"), ".")
	for i := 0; i < len(pa) || i < len(pb); i++ {
		var x, y int
		if i < len(pa) {
			x, _ = strconv.Atoi(pa[i])
		}
		if i < len(pb) {
			y, _ = strconv.Atoi(pb[i])
		}
		if x != y {
			if x > y {
				return 1
			}
			return -1
		}
	}
	return 0
}

// Worktree is a temporary detached checkout of one commit. Nothing in the
// user's working tree, index, branch or stash is touched: `git worktree add
// --detach` only adds an entry under .git/worktrees, which Remove deletes again.
type Worktree struct {
	Path  string // the checkout
	tmp   string // the temp folder that holds it
	repo  Git
	links []string // junctions/symlinks made inside it (unlinked before removal)
}

// AddWorktree checks sha out into a new folder under parent (os.TempDir() when
// empty).
func AddWorktree(ctx context.Context, repo Git, sha, parent string) (*Worktree, error) {
	tmp, err := os.MkdirTemp(parent, "justdev-")
	if err != nil {
		return nil, fmt.Errorf("make temp folder: %w", err)
	}
	w := &Worktree{Path: filepath.Join(tmp, "src"), tmp: tmp, repo: repo}
	if _, err := repo.out(ctx, "worktree", "add", "--detach", "--quiet", w.Path, sha); err != nil {
		w.Remove()
		return nil, fmt.Errorf("git worktree add: %w", err)
	}
	return w, nil
}

// track records a link inside the worktree so Remove unlinks it first: a
// recursive delete must never walk into a shared cache through a junction.
func (w *Worktree) track(link string) { w.links = append(w.links, link) }

// Remove unlinks every tracked link, removes the worktree (forced, so a dirty
// or half-built tree goes too), deletes the temp folder and prunes git's
// worktree list. Safe to call twice. Uses its own context so it still runs
// after Ctrl+C cancelled the build's.
func (w *Worktree) Remove() error {
	ctx, cancel := context.WithTimeout(context.Background(), 2*time.Minute)
	defer cancel()
	var errs []error
	for _, l := range w.links {
		if err := Unlink(l); err != nil && !os.IsNotExist(err) {
			errs = append(errs, fmt.Errorf("unlink %s: %w", l, err))
		}
	}
	w.links = nil
	if _, err := os.Stat(w.Path); err == nil {
		// Files can stay locked for a moment after a child exits on Windows.
		var err error
		for i := 0; i < 5; i++ {
			if _, err = w.repo.out(ctx, "worktree", "remove", "--force", "--force", w.Path); err == nil {
				break
			}
			time.Sleep(time.Duration(i+1) * 400 * time.Millisecond)
		}
	}
	var rmErr error
	for i := 0; i < 5; i++ {
		if rmErr = os.RemoveAll(w.tmp); rmErr == nil {
			break
		}
		time.Sleep(time.Duration(i+1) * 400 * time.Millisecond)
	}
	if rmErr != nil {
		errs = append(errs, fmt.Errorf("delete %s: %w", w.tmp, rmErr))
	}
	if _, err := w.repo.out(ctx, "worktree", "prune"); err != nil {
		errs = append(errs, err)
	}
	return errors.Join(errs...)
}
