package errs_test

import (
	"encoding/json"
	"go/ast"
	"go/parser"
	"go/token"
	"os"
	"path/filepath"
	"regexp"
	"runtime"
	"sort"
	"strings"
	"testing"

	"github.com/stretchr/testify/require"
	"google.golang.org/protobuf/reflect/protoreflect"
	"google.golang.org/protobuf/reflect/protoregistry"
	"google.golang.org/protobuf/types/descriptorpb"

	// Every generated package, so the registry holds every *Err message.
	// TestGuard_EveryGenPackageImported fails when a new one is missing here.
	_ "github.com/justmart/backend/gen/auth_iface/v1"
	_ "github.com/justmart/backend/gen/backup_iface/v1"
	_ "github.com/justmart/backend/gen/branch_iface/v1"
	_ "github.com/justmart/backend/gen/connector_iface/v1"
	_ "github.com/justmart/backend/gen/customer_iface/v1"
	_ "github.com/justmart/backend/gen/error_iface/v1"
	_ "github.com/justmart/backend/gen/finance_iface/v1"
	_ "github.com/justmart/backend/gen/health_iface/v1"
	_ "github.com/justmart/backend/gen/inventory_iface/v1"
	_ "github.com/justmart/backend/gen/metric_iface/v1"
	_ "github.com/justmart/backend/gen/pos_iface/v1"
	_ "github.com/justmart/backend/gen/prescription_iface/v1"
	_ "github.com/justmart/backend/gen/purchasing_iface/v1"
	_ "github.com/justmart/backend/gen/settings_iface/v1"
	_ "github.com/justmart/backend/gen/stocktake_iface/v1"
	_ "github.com/justmart/backend/gen/unit_iface/v1"
	_ "github.com/justmart/backend/gen/user_iface/v1"
	_ "github.com/justmart/backend/gen/warehouse_iface/v1"
)

// notMigrated lists the service packages still sending legacy token / prose
// errors (common.TokenError, connect.NewError with errors.New / fmt.Errorf).
// Cards E2..E5 migrate them and DELETE their line here; the list must be empty
// after E5, when common.TokenError is deleted too. A package listed here that
// is already clean fails the test (so the list only shrinks).
var notMigrated = map[string]bool{
	"auth":             true,
	"backup":           true,
	"batch":            true,
	"branch":           true,
	"category":         true,
	"channel":          true,
	"common":           true,
	"connector":        true,
	"customer":         true,
	"finance":          true,
	"kitchen":          true,
	"manufacturer":     true,
	"modifier":         true,
	"prescription":     true,
	"priceagreement":   true,
	"productdiscount":  true,
	"productpricetier": true,
	"purchasing":       true,
	"recipe":           true,
	"restoreport":      true,
	"sale":             true,
	"settings":         true,
	"shift":            true,
	"statement":        true,
	"stock":            true,
	"stocktake":        true,
	"supplier":         true,
	"table":            true,
	"transfer":         true,
	"unit":             true,
	"user":             true,
	"warehouse":        true,
}

func backendDir(t *testing.T) string {
	t.Helper()
	_, file, _, ok := runtime.Caller(0)
	require.True(t, ok)
	return filepath.Clean(filepath.Join(filepath.Dir(file), "..", ".."))
}

// wrappers returns every typed-error wrapper message: a message named *Err
// with a oneof named "error" (CommonErr, ProductServiceErr, ...).
func wrappers() []protoreflect.MessageDescriptor {
	var out []protoreflect.MessageDescriptor
	protoregistry.GlobalFiles.RangeFiles(func(fd protoreflect.FileDescriptor) bool {
		msgs := fd.Messages()
		for i := 0; i < msgs.Len(); i++ {
			m := msgs.Get(i)
			if strings.HasSuffix(string(m.Name()), "Err") && m.Oneofs().ByName("error") != nil {
				out = append(out, m)
			}
		}
		return true
	})
	sort.Slice(out, func(i, j int) bool { return out[i].FullName() < out[j].FullName() })
	return out
}

// wrapperKey: CommonErr -> "common", ProductServiceErr -> "productService".
func wrapperKey(m protoreflect.MessageDescriptor) string {
	n := strings.TrimSuffix(string(m.Name()), "Err")
	return strings.ToLower(n[:1]) + n[1:]
}

var placeholderRe = regexp.MustCompile(`\{\{\s*([A-Za-z0-9_]+)`)

func loadLocale(t *testing.T, lang string) map[string]any {
	t.Helper()
	p := filepath.Join(backendDir(t), "..", "frontend_v2", "src", "core", "locales", lang+".json")
	b, err := os.ReadFile(p)
	require.NoError(t, err)
	var d map[string]any
	require.NoError(t, json.Unmarshal(b, &d))
	se, _ := d["serverErrors"].(map[string]any)
	require.NotNil(t, se, "%s: no serverErrors", p)
	return se
}

// Every typed-error case has its text in BOTH frontend_v2 locales
// (serverErrors.<wrapper>.<case>, plus optional <case>_<context> variants),
// and every {{placeholder}} is one of the case message's fields.
// acceptance: ERR-6
func TestGuard_EveryErrorCaseIsTranslated(t *testing.T) {
	ws := wrappers()
	names := map[string]bool{}
	for _, w := range ws {
		names[string(w.FullName())] = true
	}
	require.True(t, names["error_iface.v1.CommonErr"], "CommonErr registered")
	require.True(t, names["inventory_iface.v1.ProductServiceErr"], "ProductServiceErr registered")

	for _, lang := range []string{"id", "en"} {
		se := loadLocale(t, lang)
		for _, w := range ws {
			key := wrapperKey(w)
			group, _ := se[key].(map[string]any)
			fields := w.Oneofs().ByName("error").Fields()
			for i := 0; i < fields.Len(); i++ {
				f := fields.Get(i)
				caseKey := f.JSONName()
				full := "serverErrors." + key + "." + caseKey
				texts := map[string]string{}
				for k, v := range group {
					if k == caseKey || strings.HasPrefix(k, caseKey+"_") {
						s, _ := v.(string)
						texts[k] = s
					}
				}
				if _, ok := texts[caseKey]; !ok {
					t.Errorf("%s: missing %s (frontend_v2/src/core/locales/%s.json)", lang, full, lang)
					continue
				}
				allowed := map[string]bool{}
				mf := f.Message().Fields()
				for j := 0; j < mf.Len(); j++ {
					allowed[mf.Get(j).JSONName()] = true
				}
				for k, s := range texts {
					require.NotEmpty(t, strings.TrimSpace(s), "%s: serverErrors.%s.%s is empty", lang, key, k)
					for _, m := range placeholderRe.FindAllStringSubmatch(s, -1) {
						if !allowed[m[1]] {
							t.Errorf("%s: serverErrors.%s.%s names {{%s}}, not a field of %s", lang, key, k, m[1], f.Message().FullName())
						}
					}
				}
			}
		}
	}
}

// The blank imports above must cover every generated package, or a new
// service's *Err would escape the translation guard.
func TestGuard_EveryGenPackageImported(t *testing.T) {
	registered := map[string]bool{}
	protoregistry.GlobalFiles.RangeFiles(func(fd protoreflect.FileDescriptor) bool {
		if o, ok := fd.Options().(*descriptorpb.FileOptions); ok {
			gp := strings.SplitN(o.GetGoPackage(), ";", 2)[0]
			registered[strings.TrimPrefix(gp, "github.com/justmart/backend/")] = true
		}
		return true
	})
	matches, err := filepath.Glob(filepath.Join(backendDir(t), "gen", "*", "*", "*.pb.go"))
	require.NoError(t, err)
	require.NotEmpty(t, matches)
	for _, m := range matches {
		rel, err := filepath.Rel(backendDir(t), filepath.Dir(m))
		require.NoError(t, err)
		rel = filepath.ToSlash(rel)
		require.True(t, registered[rel], "add a blank import of github.com/justmart/backend/%s to guard_test.go", rel)
	}
}

// No service package outside notMigrated sends prose or a legacy token:
// connect.NewError(code, errors.New(...) / fmt.Errorf(...)) and
// common.TokenError(...) are refused.
// acceptance: ERR-7
func TestGuard_NoVerboseErrorsInMigratedServices(t *testing.T) {
	root := filepath.Join(backendDir(t), "internal", "service")
	offenders := map[string][]string{}
	err := filepath.WalkDir(root, func(path string, d os.DirEntry, err error) error {
		if err != nil || d.IsDir() || !strings.HasSuffix(path, ".go") || strings.HasSuffix(path, "_test.go") {
			return err
		}
		rel, _ := filepath.Rel(root, filepath.Dir(path))
		pkg := strings.SplitN(filepath.ToSlash(rel), "/", 2)[0]
		fset := token.NewFileSet()
		f, perr := parser.ParseFile(fset, path, nil, 0)
		if perr != nil {
			return perr
		}
		ast.Inspect(f, func(n ast.Node) bool {
			call, ok := n.(*ast.CallExpr)
			if !ok {
				return true
			}
			switch {
			case isSel(call.Fun, "common", "TokenError"), isIdent(call.Fun, "TokenError") && pkg == "common":
				offenders[pkg] = append(offenders[pkg], fset.Position(call.Pos()).String()+" TokenError")
			case isSel(call.Fun, "connect", "NewError") && len(call.Args) == 2:
				if inner, ok := call.Args[1].(*ast.CallExpr); ok &&
					(isSel(inner.Fun, "errors", "New") || isSel(inner.Fun, "fmt", "Errorf")) {
					offenders[pkg] = append(offenders[pkg], fset.Position(call.Pos()).String()+" prose")
				}
			}
			return true
		})
		return nil
	})
	require.NoError(t, err)

	for pkg, where := range offenders {
		if !notMigrated[pkg] {
			t.Errorf("service/%s is migrated to typed errors (docs/errors.md) but still sends prose or a legacy token:\n  %s",
				pkg, strings.Join(where, "\n  "))
		}
	}
	for pkg := range notMigrated {
		if len(offenders[pkg]) == 0 {
			t.Errorf("service/%s has no legacy errors left: delete it from notMigrated in guard_test.go", pkg)
		}
	}
}

func isSel(e ast.Expr, x, sel string) bool {
	s, ok := e.(*ast.SelectorExpr)
	if !ok {
		return false
	}
	id, ok := s.X.(*ast.Ident)
	return ok && id.Name == x && s.Sel.Name == sel
}

func isIdent(e ast.Expr, name string) bool {
	id, ok := e.(*ast.Ident)
	return ok && id.Name == name
}
