package browser

import (
	"bytes"
	"context"
	"log/slog"
	"regexp"
	"strings"
	"sync"
	"testing"
	"time"

	"github.com/glebarez/sqlite"
	"github.com/wargasipil/san_e2e"
	"gorm.io/gorm"
	gormlogger "gorm.io/gorm/logger"
)

// Typed errors (docs/errors.md) as the shop sees them in frontend_v2: a
// refusal with data is formatted in the shop's words on the field it is
// about; a server failure shows only "Terjadi kesalahan (kode X)" while the
// server's log keeps the original under that reference.

func errShot(p *san_e2e.Page, name string) { stinShot(p, name) }

// A taken SKU is refused ON the SKU field, naming the product that has it.
// acceptance: ERR-9
func TestV2Errors_TakenSkuOnTheField(t *testing.T) {
	t.Parallel()
	s := NewShop(t, V2())
	m := marker()
	first := s.Product(t, "PCT"+m, "Paracetamol "+m, "tablet", 2500)

	for _, phone := range []bool{false, true} {
		var p *san_e2e.Page
		if phone {
			p = s.OwnerPage(t, Phone())
		} else {
			p = s.OwnerPage(t)
		}
		p.Goto("/products/new")
		p.CSS(`input[name="name"]`).Fill("Paracetamol baru " + m)
		p.CSS(`input[name="sku"]`).Fill(first.GetSku())
		p.CSS(`input[name="unit"]`).Fill("tablet")
		p.Label("Harga jual, baris 1").Fill("3000")
		p.Role("button", "Simpan").Last().Click()

		want := "SKU " + first.GetSku() + " sudah dipakai " + first.GetName()
		san_e2e.Expect(p.Text(want).First()).ToBeVisible()
		san_e2e.Expect(p.CSS(`input[name="sku"][aria-invalid="true"]`)).ToBeVisible()
		p.CSS(`input[name="sku"]`).ScrollIntoView()
		if phone {
			NoSideScroll(t, p)
			errShot(p, "err-sku-taken-390")
		} else {
			errShot(p, "err-sku-taken-1280")
		}
	}
}

// logTee copies every slog record into a buffer while the test runs (the
// shop's server runs in this process and logs through slog.Default).
type logTee struct {
	next slog.Handler
	mu   *sync.Mutex
	buf  *bytes.Buffer
}

func (h logTee) Enabled(ctx context.Context, l slog.Level) bool { return true }
func (h logTee) Handle(ctx context.Context, r slog.Record) error {
	h.mu.Lock()
	var line strings.Builder
	line.WriteString(r.Message)
	r.Attrs(func(a slog.Attr) bool {
		line.WriteString(" " + a.Key + "=" + a.Value.String())
		return true
	})
	h.buf.WriteString(line.String() + "\n")
	h.mu.Unlock()
	if h.next.Enabled(ctx, r.Level) {
		return h.next.Handle(ctx, r)
	}
	return nil
}
func (h logTee) WithAttrs(as []slog.Attr) slog.Handler {
	return logTee{next: h.next.WithAttrs(as), mu: h.mu, buf: h.buf}
}
func (h logTee) WithGroup(n string) slog.Handler {
	return logTee{next: h.next.WithGroup(n), mu: h.mu, buf: h.buf}
}

var refRe = regexp.MustCompile(`kode ([A-Z0-9]{6})`)

// A server failure the user cannot fix shows the generic text with a
// reference, never the database's words; the server log has the original
// error under the same reference.
// acceptance: ERR-10
func TestV2Errors_InternalErrorShowsAReference(t *testing.T) {
	var mu sync.Mutex
	var buf bytes.Buffer
	prev := slog.Default()
	slog.SetDefault(slog.New(logTee{next: prev.Handler(), mu: &mu, buf: &buf}))
	t.Cleanup(func() { slog.SetDefault(prev) })

	s := NewShop(t, V2())
	m := marker()
	// Force a database failure on the next product insert.
	db, err := gorm.Open(sqlite.Open("file:"+s.DBPath+"?_pragma=busy_timeout(5000)"), &gorm.Config{Logger: gormlogger.Default.LogMode(gormlogger.Silent)})
	if err != nil {
		t.Fatal(err)
	}
	if err := db.Exec(`CREATE TRIGGER err_e2e_boom BEFORE INSERT ON products
		BEGIN SELECT RAISE(ABORT, 'forced failure for the ERR-10 test'); END`).Error; err != nil {
		t.Fatal(err)
	}
	sqlDB, _ := db.DB()
	_ = sqlDB.Close()

	for _, phone := range []bool{false, true} {
		var p *san_e2e.Page
		if phone {
			p = s.OwnerPage(t, Phone())
		} else {
			p = s.OwnerPage(t)
		}
		p.Goto("/products/new")
		p.CSS(`input[name="name"]`).Fill("Vitamin C " + m)
		p.CSS(`input[name="sku"]`).Fill("VC" + m)
		p.CSS(`input[name="unit"]`).Fill("tablet")
		p.Label("Harga jual, baris 1").Fill("1500")
		p.Role("button", "Simpan").Last().Click()

		msg := p.Text(`/^Terjadi kesalahan \(kode [A-Z0-9]{6}\)\.$/`).First()
		san_e2e.Expect(msg).ToBeVisible()
		san_e2e.Expect(p.Text("/forced failure|constraint/")).ToHaveCount(0)
		got := refRe.FindStringSubmatch(msg.InnerText())
		if got == nil {
			t.Fatalf("no reference in %q", msg.InnerText())
		}
		ref := got[1]
		mu.Lock()
		log := buf.String()
		mu.Unlock()
		var line string
		for _, l := range strings.Split(log, "\n") {
			if strings.Contains(l, "reference="+ref) {
				line = l
			}
		}
		if !strings.Contains(line, "forced failure for the ERR-10 test") || !strings.Contains(line, "CreateProduct") {
			t.Fatalf("server log has no original error for reference %s; line %q", ref, line)
		}
		time.Sleep(time.Second) // the toast's slide-in, for the screenshot
		if phone {
			NoSideScroll(t, p)
			errShot(p, "err-internal-390")
		} else {
			errShot(p, "err-internal-1280")
		}
	}
}
