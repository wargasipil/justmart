package business

import (
	"bytes"
	"fmt"
	"os"
	"path/filepath"
	"regexp"
	"strings"
)

// topBusiness finds a top-level `business:` key (any trailing comment).
var topBusiness = regexp.MustCompile(`^business:\s*(#.*)?$`)

// WriteConfigType writes `business.type: <t>` into the YAML file at path by
// editing the text, so every comment, blank line, key order and line ending
// the operator wrote stays as it was (a YAML encoder round trip drops blank
// lines and re-indents). Three shapes are handled:
//   - no `business:` key: a commented block is appended at the end;
//   - `business:` with child keys but no `type:`: `type:` is inserted as its
//     first child, at the children's indentation;
//   - `business:` with nothing under it: `  type:` is inserted below.
//
// A `type:` already under `business:` is left alone (the caller only writes
// when the key is missing), and a flow-style `business: {...}` is refused
// rather than guessed at. The file is replaced atomically (temp + rename).
func WriteConfigType(path, t string) error {
	raw, err := os.ReadFile(path)
	if err != nil {
		return err
	}
	eol := "\n"
	if bytes.Contains(raw, []byte("\r\n")) {
		eol = "\r\n"
	}
	lines := strings.Split(strings.ReplaceAll(string(raw), "\r\n", "\n"), "\n")

	at := -1
	for i, l := range lines {
		if topBusiness.MatchString(l) {
			at = i
			break
		}
		if strings.HasPrefix(l, "business:") {
			return fmt.Errorf("%s: `business:` is not a plain block; set business.type by hand", path)
		}
	}

	var out []string
	if at < 0 {
		// Drop trailing empty lines, append the block, end with one newline.
		end := len(lines)
		for end > 0 && strings.TrimSpace(lines[end-1]) == "" {
			end--
		}
		out = append(out, lines[:end]...)
		out = append(out,
			"",
			"# Business type: pharmacy (apotek) or retail (toko). Set here only (there is",
			"# no switch in Pengaturan); change it by editing this line and restarting.",
			"# Written by Justmart from the type this shop had before the setting moved here.",
			"business:",
			"  type: "+t,
			"",
		)
	} else {
		// The block's children: the following lines indented deeper than the key.
		indent := ""
		for j := at + 1; j < len(lines); j++ {
			l := lines[j]
			if strings.TrimSpace(l) == "" || strings.HasPrefix(strings.TrimSpace(l), "#") {
				continue
			}
			if l[0] != ' ' && l[0] != '\t' {
				break
			}
			ws := l[:len(l)-len(strings.TrimLeft(l, " \t"))]
			if strings.HasPrefix(strings.TrimSpace(l), "type:") {
				return nil // already set
			}
			if indent == "" {
				indent = ws
			}
		}
		if indent == "" {
			indent = "  "
		}
		out = append(out, lines[:at+1]...)
		out = append(out, indent+"type: "+t)
		out = append(out, lines[at+1:]...)
	}

	text := strings.Join(out, "\n")
	if eol != "\n" {
		text = strings.ReplaceAll(text, "\n", eol)
	}
	info, err := os.Stat(path)
	if err != nil {
		return err
	}
	tmp, err := os.CreateTemp(filepath.Dir(path), ".config-*.yaml")
	if err != nil {
		return err
	}
	if _, err := tmp.WriteString(text); err != nil {
		tmp.Close()
		os.Remove(tmp.Name())
		return err
	}
	if err := tmp.Close(); err != nil {
		os.Remove(tmp.Name())
		return err
	}
	_ = os.Chmod(tmp.Name(), info.Mode().Perm())
	if err := os.Rename(tmp.Name(), path); err != nil {
		os.Remove(tmp.Name())
		return err
	}
	return nil
}
