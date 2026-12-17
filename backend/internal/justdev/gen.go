package justdev

import (
	"context"
	"crypto/sha256"
	"encoding/hex"
	"fmt"
	"io/fs"
	"os"
	"path/filepath"
	"sort"
	"strings"
)

// GenDirs are the generated trees `justdev gen` writes (repo-relative).
var GenDirs = []string{"backend/gen", "frontend/src/gen", "backend/internal/server/wire_gen.go"}

// GenResult is what `justdev gen` changed, by content (line endings ignored).
type GenResult struct {
	Added, Modified, Removed []string
	// Reverted are files whose only change was line endings (buf writes LF,
	// the checkout has core.autocrlf=true): put back with git checkout.
	Reverted []string
}

// Gen regenerates in dependency order: frontend/node_modules (buf's TS plugin
// is a local devDependency) -> buf generate (Go + TS) -> wire. Then it applies
// the autocrlf rule (a file whose diff is only CR/LF goes back to HEAD) and
// reports the files whose content really changed.
func Gen(ctx context.Context, r *Runner, repo string, allowInstall bool) (*GenResult, error) {
	before, err := hashTrees(repo, GenDirs)
	if err != nil {
		return nil, err
	}
	if err := ensureNodeModules(ctx, r, filepath.Join(repo, "frontend"), allowInstall); err != nil {
		return nil, err
	}
	// A stale token in ~/_netrc breaks buf's remote plugins (they are public):
	// point NETRC at an empty file.
	netrc := filepath.Join(os.TempDir(), "justdev-empty-netrc")
	_ = os.WriteFile(netrc, nil, 0o600)
	r.Logf("gen: buf generate")
	if err := r.Run(ctx, "buf generate", repo, []string{"NETRC=" + netrc}, "buf", "generate"); err != nil {
		return nil, err
	}
	r.Logf("gen: wire")
	if err := r.Run(ctx, "wire", filepath.Join(repo, "backend"), nil, "go", "tool", "wire", "./internal/server"); err != nil {
		return nil, err
	}
	res := &GenResult{}
	reverted, err := revertEOLOnly(ctx, r, repo, GenDirs)
	if err != nil {
		return nil, err
	}
	res.Reverted = reverted
	after, err := hashTrees(repo, GenDirs)
	if err != nil {
		return nil, err
	}
	res.Added, res.Modified, res.Removed = DiffHashes(before, after)
	return res, nil
}

// revertEOLOnly checks out (from the index) every tracked file under paths
// that git reports modified but whose diff ignoring CR at EOL is empty.
func revertEOLOnly(ctx context.Context, r *Runner, repo string, paths []string) ([]string, error) {
	out, err := r.Output(ctx, "git status", repo, nil, "git", append([]string{"status", "--porcelain", "--"}, paths...)...)
	if err != nil {
		return nil, err
	}
	var reverted []string
	for _, ln := range strings.Split(strings.ReplaceAll(out, "\r\n", "\n"), "\n") {
		if len(ln) < 4 || ln[:2] != " M" {
			continue
		}
		file := strings.Trim(ln[3:], `"`)
		// --quiet: exit 1 = a real content change, 0 = only line endings.
		if err := r.Run(ctx, "git diff", repo, nil, "git", "diff", "--quiet", "--ignore-cr-at-eol", "--", file); err != nil {
			continue
		}
		reverted = append(reverted, file)
	}
	// Batches keep the command line short on Windows.
	for i := 0; i < len(reverted); i += 100 {
		j := min(i+100, len(reverted))
		if err := r.Run(ctx, "git checkout", repo, nil, "git", append([]string{"checkout", "--"}, reverted[i:j]...)...); err != nil {
			return nil, err
		}
	}
	return reverted, nil
}

// hashTrees maps repo-relative file -> sha256 of its content with CRLF
// normalised, so a line-ending flip does not count as a change.
func hashTrees(repo string, paths []string) (map[string]string, error) {
	m := map[string]string{}
	for _, p := range paths {
		root := filepath.Join(repo, filepath.FromSlash(p))
		err := filepath.WalkDir(root, func(path string, d fs.DirEntry, err error) error {
			if err != nil {
				if os.IsNotExist(err) {
					return nil
				}
				return err
			}
			if d.IsDir() {
				return nil
			}
			b, err := os.ReadFile(path)
			if err != nil {
				return err
			}
			sum := sha256.Sum256([]byte(strings.ReplaceAll(string(b), "\r\n", "\n")))
			rel, _ := filepath.Rel(repo, path)
			m[filepath.ToSlash(rel)] = hex.EncodeToString(sum[:])
			return nil
		})
		if err != nil {
			return nil, err
		}
	}
	return m, nil
}

// DiffHashes compares two hashTrees results.
func DiffHashes(before, after map[string]string) (added, modified, removed []string) {
	for f, h := range after {
		switch b, ok := before[f]; {
		case !ok:
			added = append(added, f)
		case b != h:
			modified = append(modified, f)
		}
	}
	for f := range before {
		if _, ok := after[f]; !ok {
			removed = append(removed, f)
		}
	}
	sort.Strings(added)
	sort.Strings(modified)
	sort.Strings(removed)
	return
}

// Report renders a GenResult for the terminal.
func (g *GenResult) Report() string {
	var b strings.Builder
	n := len(g.Added) + len(g.Modified) + len(g.Removed)
	if n == 0 {
		b.WriteString("gen: no generated file changed\n")
	} else {
		fmt.Fprintf(&b, "gen: %d generated file(s) changed\n", n)
	}
	for _, s := range []struct {
		tag   string
		files []string
	}{{"A", g.Added}, {"M", g.Modified}, {"D", g.Removed}} {
		for _, f := range s.files {
			fmt.Fprintf(&b, "  %s %s\n", s.tag, f)
		}
	}
	if len(g.Reverted) > 0 {
		fmt.Fprintf(&b, "gen: %d file(s) differed only in line endings and were put back (core.autocrlf)\n", len(g.Reverted))
	}
	return b.String()
}
