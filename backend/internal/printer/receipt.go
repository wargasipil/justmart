package printer

import (
	"fmt"
	"strings"
	"time"
)

// Receipt is the rendering-ready view of a completed sale. The caller is
// expected to denormalize product names / cashier name / customer name
// before handing it in (the printer package does NOT touch the DB).
type Receipt struct {
	SaleNo       string
	CompletedAt  time.Time
	Cashier      string
	Customer     string // optional; empty = walk-in
	Items        []ReceiptLine
	Subtotal     int64
	CartDiscount int64 // subtotal-level discount (resolved amount); 0 = none
	BiayaJasa    int64 // service fee (pharmacy resep); 0 = not applicable
	Total        int64
	Paid         int64
	Payment      string // "CASH" | "NON_CASH" | "SPLIT"
	Change       int64
	// Restaurant (card R3): the service charge ("Servis 5%"; 0 = none) and,
	// for a bill paid with several methods, its tenders (Payment = "SPLIT").
	ServiceCharge   int64
	ServiceChargeBP int32
	Tenders         []ReceiptTender
	// The order's queue number (A-027) and name; 0 / "" = none.
	QueueNo   int32
	OrderName string
	// Kasir resto (card R5): the order type in words ("Makan di sini",
	// "Bawa pulang", "Ojol"; "" = none), printed under the queue line.
	OrderType string
	// Saluran penjualan (card R9): an ojol order's channel ("GoFood") and the
	// platform's order number; the platform pays, so "Bayar (GoFood)".
	Channel    string
	ChannelRef string
	// Tempo (credit sale, card CU1): the receipt prints "Uang muka" (the down
	// payment, Rp 0 when none), "Sisa" (still owed) and the due date in place
	// of the Bayar line. DueDate is "YYYY-MM-DD".
	Credit      bool
	DownPayment int64
	Outstanding int64
	DueDate     string
}

// ReceiptTender is one tender of a split payment.
type ReceiptTender struct {
	Method   string // "CASH" | "QRIS" | "CARD"
	Amount   int64
	Received int64 // CASH: what was handed over
}

type ReceiptLine struct {
	Qty       int32
	UnitName  string // selling unit (e.g. "strip"); empty for legacy/base-only lines
	Name      string
	LineTotal int64
	// Menu options (card R6): the picks ("Level 3", "Telur ceplok") and the
	// kitchen note, printed under the line when set.
	Options []string
	Note    string
}

// Settings collects per-shop appearance config (header/footer text, paper
// width). Validate sets sane defaults so callers can pass a zero-value struct
// for testing.
type Settings struct {
	Width      int
	Header     []string
	Footer     []string
	OpenDrawer bool
	// Logo is the shop's receipt logo for this paper width (nil = none or
	// switched off), printed centred above the header (card CF1).
	Logo *Bitmap
}

func (s *Settings) normalize() {
	if s.Width <= 0 {
		s.Width = 32
	}
}

// Render produces a complete ESC/POS byte stream for the receipt.
func Render(r Receipt, s Settings) []byte {
	s.normalize()
	b := NewBuilder()

	// Logo: centred in the full head width, above everything else.
	if s.Logo != nil && s.Logo.Valid() {
		b.AlignCenter()
		b.Raster(s.Logo.CenteredIn(PaperDotsForWidth(s.Width)))
	}

	// Header: centered, bold first line.
	b.AlignCenter()
	for i, line := range s.Header {
		if i == 0 {
			b.Bold(true).Line(line).Bold(false)
		} else {
			b.Line(line)
		}
	}
	if len(s.Header) > 0 {
		b.Line(rule(s.Width, '='))
	}

	// Meta block (left-aligned).
	b.AlignLeft()
	if r.SaleNo != "" {
		b.Line("No: " + r.SaleNo)
	}
	if !r.CompletedAt.IsZero() {
		b.Line(r.CompletedAt.Format("2006-01-02 15:04"))
	}
	if r.Cashier != "" {
		b.Line("Kasir: " + r.Cashier)
	}
	if r.Customer != "" {
		b.Line("Pelanggan: " + r.Customer)
	}
	if r.QueueNo > 0 {
		q := fmt.Sprintf("Antrian: A-%03d", r.QueueNo)
		if r.OrderName != "" {
			q += " " + r.OrderName
		}
		b.Line(q)
	}
	if r.OrderType != "" {
		ot := r.OrderType
		if r.Channel != "" {
			ot += " - " + r.Channel
		}
		b.Line(clip("Pesanan: "+ot, s.Width))
	}
	if r.ChannelRef != "" {
		b.Line(clip("No. "+r.Channel+": "+r.ChannelRef, s.Width))
	}
	b.Line(rule(s.Width, '-'))

	// Items.
	for _, it := range r.Items {
		title := fmt.Sprintf("%d x %s", it.Qty, it.Name)
		if it.UnitName != "" {
			title = fmt.Sprintf("%d %s x %s", it.Qty, it.UnitName, it.Name)
		}
		amount := formatIDR(it.LineTotal)
		b.Line(twoCol(s.Width, title, amount))
		if len(it.Options) > 0 {
			b.Line(clip("  "+strings.Join(it.Options, ", "), s.Width))
		}
		if it.Note != "" {
			b.Line(clip("  Catatan: "+it.Note, s.Width))
		}
	}
	b.Line(rule(s.Width, '-'))

	// Totals.
	b.Line(twoCol(s.Width, "Subtotal", formatIDR(r.Subtotal)))
	if r.CartDiscount > 0 {
		b.Line(twoCol(s.Width, "Diskon", formatIDR(-r.CartDiscount)))
	}
	if r.BiayaJasa > 0 {
		b.Line(twoCol(s.Width, "Biaya jasa", formatIDR(r.BiayaJasa)))
	}
	if r.ServiceCharge > 0 {
		b.Line(twoCol(s.Width, "Servis "+formatPercentBP(r.ServiceChargeBP), formatIDR(r.ServiceCharge)))
	}
	b.Bold(true).Line(twoCol(s.Width, "TOTAL", formatIDR(r.Total))).Bold(false)
	if len(r.Tenders) > 0 {
		for _, t := range r.Tenders {
			paid := t.Amount
			if t.Method == "CASH" && t.Received > t.Amount {
				paid = t.Received
			}
			b.Line(twoCol(s.Width, "Bayar ("+tenderLabel(t.Method)+")", formatIDR(paid)))
		}
		if r.Change > 0 {
			b.Line(twoCol(s.Width, "Kembali", formatIDR(r.Change)))
		}
	} else if r.Credit {
		// Tempo: what was paid now (Rp 0 with no down payment), the change of
		// a cash down payment, what is still owed and when.
		label := "Uang muka"
		if r.DownPayment > 0 && (r.Payment == "CASH" || r.Payment == "NON_CASH") {
			label += " (" + paymentLabel(r.Payment) + ")"
		}
		b.Line(twoCol(s.Width, label, formatIDR(r.DownPayment)))
		if r.Payment == "CASH" && r.Change > 0 {
			b.Line(twoCol(s.Width, "Kembali", formatIDR(r.Change)))
		}
		b.Bold(true).Line(twoCol(s.Width, "Sisa", formatIDR(r.Outstanding))).Bold(false)
		if d, err := time.Parse("2006-01-02", r.DueDate); err == nil {
			b.Line(twoCol(s.Width, "Jatuh tempo", d.Format("02-01-2006")))
		}
	} else {
		payLabel := paymentLabel(r.Payment)
		if r.Channel != "" {
			payLabel = r.Channel
		}
		b.Line(twoCol(s.Width, "Bayar ("+payLabel+")", formatIDR(r.Paid)))
		if r.Payment == "CASH" && r.Channel == "" {
			b.Line(twoCol(s.Width, "Kembali", formatIDR(r.Change)))
		}
	}
	b.Line(rule(s.Width, '='))

	// Footer.
	b.AlignCenter()
	for _, line := range s.Footer {
		b.Line(line)
	}

	// Tail: blank lines so the cut/tear is clear of content, then cut, then
	// optional drawer kick.
	b.Feed(4)
	b.Cut()
	if s.OpenDrawer {
		b.OpenDrawer()
	}
	return b.Bytes()
}

// clip cuts a line to the paper width (runes), so an option list or a long
// note never wraps under the next line's amount.
func clip(s string, width int) string {
	r := []rune(s)
	if width > 0 && len(r) > width {
		return string(r[:width])
	}
	return s
}

// rule returns a string of `width` copies of `ch`.
func rule(width int, ch byte) string {
	if width <= 0 {
		return ""
	}
	return strings.Repeat(string(ch), width)
}

// twoCol formats a left-text + right-text line padded to width. If left is too
// long to fit alongside right, it is printed on its own line and right is
// pushed to the next line, right-aligned.
func twoCol(width int, left, right string) string {
	free := width - len(right)
	if free >= len(left)+1 {
		return left + strings.Repeat(" ", free-len(left)) + right
	}
	// Wrap: left on row 1, right on row 2 right-aligned.
	pad := width - len(right)
	if pad < 0 {
		pad = 0
	}
	return left + "\n" + strings.Repeat(" ", pad) + right
}

// formatIDR renders an integer minor-unit amount as "Rp 12.345" (Indonesian
// thousands separator). Negative numbers are printed with a leading minus.
func formatIDR(n int64) string {
	neg := ""
	if n < 0 {
		neg = "-"
		n = -n
	}
	s := fmt.Sprintf("%d", n)
	// Insert dots every 3 digits from the right.
	var b strings.Builder
	for i, r := range s {
		if i > 0 && (len(s)-i)%3 == 0 {
			b.WriteByte('.')
		}
		b.WriteRune(r)
	}
	return "Rp " + neg + b.String()
}

// tenderLabel is a split-payment tender's printed name.
func tenderLabel(m string) string {
	switch m {
	case "CASH":
		return "Tunai"
	case "QRIS":
		return "QRIS"
	case "CARD":
		return "Kartu"
	default:
		return "?"
	}
}

// formatPercentBP prints basis points as a percentage ("5%", "7,5%").
func formatPercentBP(bp int32) string {
	whole, frac := bp/100, bp%100
	if frac == 0 {
		return fmt.Sprintf("%d%%", whole)
	}
	f := fmt.Sprintf("%02d", frac)
	if f[1] == '0' {
		f = f[:1]
	}
	return fmt.Sprintf("%d,%s%%", whole, f)
}

func paymentLabel(p string) string {
	switch p {
	case "CASH":
		return "Tunai"
	case "NON_CASH":
		return "Non-tunai"
	default:
		return "?"
	}
}
