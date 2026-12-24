package justdev

import (
	"bufio"
	"bytes"
	"fmt"
	"os"
	"path/filepath"
	"regexp"
	"strings"
)

// Recipe is how ONE commit builds its release, read from that commit's own
// Makefile + packaging scripts rather than assumed from today's: the embedded
// frontend, the version ldflags and the set of pieces all moved over time, and a
// build of an old tag must reproduce what that tag shipped.
type Recipe struct {
	FrontendDir    string `json:"frontend_dir"`    // e.g. "frontend" or "frontend_v2"
	FrontendSource string `json:"frontend_source"` // where FrontendDir was read from
	EmbedDir       string `json:"embed_dir"`       // where the SPA build is copied (backend/internal/web/dist)

	// A second SPA the commit embeds beside the main one: since v2.0.0 the old
	// frontend built for /lama (`npm --prefix frontend run build:lama`, copied
	// from frontend/dist-lama into backend/internal/web/dist_lama). Empty on
	// every older commit, which embeds one SPA.
	LegacyDir      string `json:"legacy_dir,omitempty"`       // e.g. "frontend"
	LegacyScript   string `json:"legacy_script,omitempty"`    // npm script, e.g. "build:lama"
	LegacyOut      string `json:"legacy_out,omitempty"`       // its output folder in LegacyDir, e.g. "dist-lama"
	LegacyEmbedDir string `json:"legacy_embed_dir,omitempty"` // e.g. backend/internal/web/dist_lama

	// The user manual the commit embeds (since v2.1.0): `npm --prefix
	// user_manual run build` (both variants into user_manual/dist), copied
	// into backend/internal/web/dist_manual. Empty on every older commit.
	ManualDir      string `json:"manual_dir,omitempty"`       // e.g. "user_manual"
	ManualEmbedDir string `json:"manual_embed_dir,omitempty"` // e.g. backend/internal/web/dist_manual

	ServerPkg string `json:"server_pkg"` // relative to backend/, e.g. ./cmd/server
	// LDFlags is the server's -ldflags with the version left as {{VERSION}}.
	LDFlags       string `json:"ldflags"`
	VersionSymbol string `json:"version_symbol"` // the -X target, e.g. main.version

	LicensedTags  string `json:"licensed_tags,omitempty"` // "license" when the commit has a licensed flavor
	LicenseModule string `json:"license_module,omitempty"`

	ConnectorPkg     string   `json:"connector_pkg,omitempty"`
	ConnectorLDFlags string   `json:"connector_ldflags,omitempty"`
	ConnectorFiles   []string `json:"connector_files,omitempty"` // copied next to the connector exe (repo-relative)

	PortableScript         string `json:"portable_script,omitempty"`
	PortableSkipExeBuild   bool   `json:"portable_skip_exe_build,omitempty"`
	PortableLicensedSwitch bool   `json:"portable_licensed_switch,omitempty"`
	InstallerScript        string `json:"installer_script,omitempty"`

	Notes []string `json:"notes,omitempty"`
}

const versionPlaceholder = "{{VERSION}}"

// RenderLDFlags fills the version in.
func (r Recipe) RenderLDFlags(version string) string {
	return strings.ReplaceAll(r.LDFlags, versionPlaceholder, version)
}

// makefile holds a Makefile's variables and target recipes (tab-indented lines).
type makefile struct {
	vars    map[string]string
	targets map[string][]string
}

func parseMakefile(b []byte) makefile {
	mf := makefile{vars: map[string]string{}, targets: map[string][]string{}}
	varRE := regexp.MustCompile(`^([A-Za-z_][A-Za-z0-9_]*)\s*(?::=|\?=|=)\s*(.*)$`)
	targetRE := regexp.MustCompile(`^([A-Za-z0-9_.\-/]+)\s*:([^=]|$)`)
	cur := ""
	sc := bufio.NewScanner(bytes.NewReader(b))
	sc.Buffer(make([]byte, 1024*1024), 1024*1024)
	for sc.Scan() {
		line := strings.TrimRight(sc.Text(), "\r")
		if strings.HasPrefix(line, "\t") {
			if cur != "" {
				mf.targets[cur] = append(mf.targets[cur], strings.TrimSpace(line))
			}
			continue
		}
		if m := varRE.FindStringSubmatch(line); m != nil {
			if _, seen := mf.vars[m[1]]; !seen {
				mf.vars[m[1]] = strings.TrimSpace(m[2])
			}
			continue
		}
		if m := targetRE.FindStringSubmatch(line); m != nil {
			cur = m[1]
			if _, ok := mf.targets[cur]; !ok {
				mf.targets[cur] = nil
			}
			continue
		}
		if strings.TrimSpace(line) != "" && !strings.HasPrefix(line, "#") {
			cur = ""
		}
	}
	return mf
}

var (
	npmBuildRE = regexp.MustCompile(`npm\s+--prefix\s+(\S+)\s+run\s+build(?:\s|$)`)
	// npmScriptRE: a second SPA's own build script (build:lama).
	npmScriptRE = regexp.MustCompile(`npm\s+--prefix\s+(\S+)\s+run\s+(build:[A-Za-z0-9_\-]+)(?:\s|$)`)
	// cpOutRE: copying that SPA's output folder (dist-lama) into its embed dir.
	cpOutRE   = regexp.MustCompile(`cp\s+-r\s+(\S+?)/(dist-[A-Za-z0-9_\-]+)/\.?\s+(\S+?)/?$`)
	cdBuildRE = regexp.MustCompile(`cd\s+(\S+)\s*&&\s*npm\s+run\s+build`)
	cpDistRE  = regexp.MustCompile(`cp\s+-r\s+(\S+?)/dist/\.?\s+(\S+?)/?$`)
	goPkgRE   = regexp.MustCompile(`\bbuild\b.*?-o\s+\S+\s+(\./cmd/\S+)`)
	ldflagsRE = regexp.MustCompile(`-ldflags\s+"([^"]*)"`)
	tagsRE    = regexp.MustCompile(`-tags\s+(\S+)`)
	cpConnRE  = regexp.MustCompile(`^cp\s+(backend/\S+)\s+dist/connector/?$`)
	xSymbolRE = regexp.MustCompile(`-X\s+([^\s=]+)=`)
)

// cpManualRE: the user manual's build copied into its embed dir.
var cpManualRE = regexp.MustCompile(`cp\s+-r\s+(\S+?)/dist/\.?\s+(\S*dist_manual)/?$`)

// DetectRecipe reads the recipe of the commit checked out at root.
func DetectRecipe(root string) (Recipe, error) {
	r := Recipe{}
	mfBytes, mfErr := os.ReadFile(filepath.Join(root, "Makefile"))
	mf := parseMakefile(mfBytes)
	if mfErr != nil {
		r.Notes = append(r.Notes, "no Makefile at this commit: using the default recipe")
	}

	// --- the user manual: its own lines of embed-web, read first so the SPA
	// rules below never take them for the app's build ------------------------
	for _, line := range mf.targets["embed-web"] {
		if m := cpManualRE.FindStringSubmatch(line); m != nil {
			r.ManualDir, r.ManualEmbedDir = m[1], m[2]
		}
	}
	isManualLine := func(line string) bool {
		return r.ManualDir != "" && (strings.Contains(line, "--prefix "+r.ManualDir+" ") || strings.HasSuffix(line, "--prefix "+r.ManualDir) ||
			strings.Contains(line, r.ManualEmbedDir) || cpManualRE.MatchString(line))
	}
	if r.ManualDir != "" {
		if _, err := os.Stat(filepath.Join(root, filepath.FromSlash(r.ManualDir), "package.json")); err != nil {
			return r, fmt.Errorf("user manual %q has no package.json at this commit", r.ManualDir)
		}
		if _, err := os.Stat(filepath.Join(root, filepath.FromSlash(r.ManualEmbedDir))); err != nil {
			return r, fmt.Errorf("embed dir %q does not exist at this commit", r.ManualEmbedDir)
		}
	}

	// --- frontend + embed dir: the commit's embed-web recipe ----------------
	for _, line := range mf.targets["embed-web"] {
		if isManualLine(line) {
			continue
		}
		if m := npmBuildRE.FindStringSubmatch(line); m != nil {
			r.FrontendDir, r.FrontendSource = m[1], "Makefile embed-web"
		} else if m := cdBuildRE.FindStringSubmatch(line); m != nil && r.FrontendDir == "" {
			r.FrontendDir, r.FrontendSource = m[1], "Makefile embed-web"
		}
		if m := cpDistRE.FindStringSubmatch(line); m != nil {
			if r.FrontendDir == "" {
				r.FrontendDir, r.FrontendSource = m[1], "Makefile embed-web"
			}
			r.EmbedDir = m[2]
		}
		if m := npmScriptRE.FindStringSubmatch(line); m != nil {
			r.LegacyDir, r.LegacyScript = m[1], m[2]
		}
		if m := cpOutRE.FindStringSubmatch(line); m != nil {
			if r.LegacyDir == "" {
				r.LegacyDir = m[1]
			}
			r.LegacyOut, r.LegacyEmbedDir = m[2], m[3]
		}
	}
	if r.LegacyDir != "" {
		if r.LegacyScript == "" || r.LegacyOut == "" || r.LegacyEmbedDir == "" {
			return r, fmt.Errorf("Makefile embed-web builds a second SPA from %s but its script / output / embed dir could not be read (script %q, out %q, embed %q)",
				r.LegacyDir, r.LegacyScript, r.LegacyOut, r.LegacyEmbedDir)
		}
		if _, err := os.Stat(filepath.Join(root, filepath.FromSlash(r.LegacyDir), "package.json")); err != nil {
			return r, fmt.Errorf("second frontend %q has no package.json at this commit", r.LegacyDir)
		}
		if _, err := os.Stat(filepath.Join(root, filepath.FromSlash(r.LegacyEmbedDir))); err != nil {
			return r, fmt.Errorf("embed dir %q does not exist at this commit", r.LegacyEmbedDir)
		}
	}
	if r.FrontendDir == "" {
		// The portable script is the other place that builds + embeds the SPA.
		if b, err := os.ReadFile(filepath.Join(root, "packaging", "windows", "build-portable.ps1")); err == nil {
			if m := regexp.MustCompile(`Join-Path \$root "([A-Za-z0-9_\-]+)\\dist\\\*"`).FindSubmatch(b); m != nil {
				r.FrontendDir, r.FrontendSource = string(m[1]), "packaging/windows/build-portable.ps1"
			}
		}
	}
	if r.FrontendDir == "" {
		r.FrontendDir, r.FrontendSource = "frontend", "default"
	}
	if r.EmbedDir == "" {
		r.EmbedDir = "backend/internal/web/dist"
	}
	if _, err := os.Stat(filepath.Join(root, filepath.FromSlash(r.FrontendDir), "package.json")); err != nil {
		return r, fmt.Errorf("frontend %q (from %s) has no package.json at this commit", r.FrontendDir, r.FrontendSource)
	}
	if _, err := os.Stat(filepath.Join(root, filepath.FromSlash(r.EmbedDir))); err != nil {
		return r, fmt.Errorf("embed dir %q does not exist at this commit", r.EmbedDir)
	}

	// --- server: dist-windows -------------------------------------------------
	r.ServerPkg = "./cmd/server"
	r.LDFlags = "-s -w -X main.version=" + versionPlaceholder
	if v, ok := mf.vars["GO_LDFLAGS"]; ok && v != "" {
		r.LDFlags = strings.ReplaceAll(v, "$(VERSION)", versionPlaceholder)
	} else if mfErr == nil {
		r.Notes = append(r.Notes, "Makefile has no GO_LDFLAGS: stamping main.version")
	}
	for _, line := range mf.targets["dist-windows"] {
		if m := goPkgRE.FindStringSubmatch(line); m != nil {
			r.ServerPkg = m[1]
		}
		if m := ldflagsRE.FindStringSubmatch(line); m != nil && !strings.Contains(m[1], "$(GO_LDFLAGS)") {
			r.LDFlags = strings.ReplaceAll(m[1], "$(VERSION)", versionPlaceholder)
		}
	}
	if !strings.Contains(r.LDFlags, versionPlaceholder) {
		r.Notes = append(r.Notes, "the commit's ldflags do not stamp a version")
	}
	if m := xSymbolRE.FindStringSubmatch(r.LDFlags); m != nil {
		r.VersionSymbol = m[1]
	}
	if _, err := os.Stat(filepath.Join(root, "backend", filepath.FromSlash(r.ServerPkg))); err != nil {
		return r, fmt.Errorf("server package backend/%s does not exist at this commit", strings.TrimPrefix(r.ServerPkg, "./"))
	}
	if r.VersionSymbol != "" && !symbolDeclared(root, r.ServerPkg, r.VersionSymbol) {
		r.Notes = append(r.Notes, fmt.Sprintf("version symbol %s not found in the source: the stamp may not apply", r.VersionSymbol))
	}

	// --- licensed flavor: dist-windows-licensed --------------------------------
	for _, line := range mf.targets["dist-windows-licensed"] {
		if m := tagsRE.FindStringSubmatch(line); m != nil {
			r.LicensedTags = m[1]
		}
	}
	if gm, err := os.ReadFile(filepath.Join(root, "backend", "go.mod")); err == nil {
		if m := regexp.MustCompile(`(?m)^\s*(\S*getresolved_license\S*)\s+v\S+`).FindSubmatch(gm); m != nil {
			r.LicenseModule = string(m[1])
		}
	}

	// --- connector: dist-connector-windows -------------------------------------
	for _, line := range mf.targets["dist-connector-windows"] {
		if m := goPkgRE.FindStringSubmatch(line); m != nil {
			r.ConnectorPkg = m[1]
			r.ConnectorLDFlags = "-s -w"
			if l := ldflagsRE.FindStringSubmatch(line); l != nil {
				r.ConnectorLDFlags = l[1]
			}
		}
		if m := cpConnRE.FindStringSubmatch(line); m != nil {
			r.ConnectorFiles = append(r.ConnectorFiles, m[1])
		}
	}
	if r.ConnectorPkg == "" {
		if _, err := os.Stat(filepath.Join(root, "backend", "cmd", "connector")); err == nil {
			r.ConnectorPkg, r.ConnectorLDFlags = "./cmd/connector", "-s -w"
		}
	}
	if r.ConnectorPkg != "" {
		if _, err := os.Stat(filepath.Join(root, "backend", filepath.FromSlash(r.ConnectorPkg))); err != nil {
			r.ConnectorPkg = ""
		}
	}

	// --- packaging scripts -------------------------------------------------------
	if b, err := os.ReadFile(filepath.Join(root, "packaging", "windows", "build-portable.ps1")); err == nil {
		r.PortableScript = "packaging/windows/build-portable.ps1"
		r.PortableSkipExeBuild = bytes.Contains(b, []byte("$SkipExeBuild"))
		r.PortableLicensedSwitch = bytes.Contains(b, []byte("$Licensed"))
	}
	if _, err := os.Stat(filepath.Join(root, "packaging", "windows", "build-windows.ps1")); err == nil {
		if _, err := os.Stat(filepath.Join(root, "packaging", "windows", "justmart.iss")); err == nil {
			r.InstallerScript = "packaging/windows/build-windows.ps1"
		}
	}
	return r, nil
}

// symbolDeclared checks that the -X target exists (a renamed variable would
// make the linker ignore the stamp silently). main.<name> is looked up in the
// server package; <import/path>.<name> in that package's folder.
func symbolDeclared(root, serverPkg, symbol string) bool {
	i := strings.LastIndex(symbol, ".")
	if i < 0 {
		return false
	}
	pkg, name := symbol[:i], symbol[i+1:]
	dir := filepath.Join(root, "backend", filepath.FromSlash(serverPkg))
	if pkg != "main" {
		mod := "github.com/justmart/backend/"
		if gm, err := os.ReadFile(filepath.Join(root, "backend", "go.mod")); err == nil {
			if m := regexp.MustCompile(`(?m)^module\s+(\S+)`).FindSubmatch(gm); m != nil {
				mod = string(m[1]) + "/"
			}
		}
		if !strings.HasPrefix(pkg, mod) {
			return false
		}
		dir = filepath.Join(root, "backend", filepath.FromSlash(strings.TrimPrefix(pkg, mod)))
	}
	decl := regexp.MustCompile(`(?m)^\s*(var\s+` + regexp.QuoteMeta(name) + `\b|` + regexp.QuoteMeta(name) + `\s+(string\s*)?=)`)
	files, _ := filepath.Glob(filepath.Join(dir, "*.go"))
	for _, f := range files {
		if strings.HasSuffix(f, "_test.go") {
			continue
		}
		if b, err := os.ReadFile(f); err == nil && decl.Match(b) {
			return true
		}
	}
	return false
}
