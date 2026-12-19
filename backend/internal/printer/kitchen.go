package printer

import (
	"fmt"
	"strings"
	"time"
)

// Dapur (card R8, mockup resto_kitchen_1 R-D7a): the 80 mm kitchen ticket,
// one per station. Big table (or queue number), the round, the time and the
// waiter, the dishes big with their options and notes under them, the queue
// number and the order type at the foot. A BATAL ticket opens with a boxed
// BATAL, says who took the dish off and why.

// KitchenTicket is what a kitchen ticket prints.
type KitchenTicket struct {
	Station   string    // "DAPUR"
	Void      bool      // a BATAL ticket
	Table     string    // "4", "4 B"; "" = a counter order
	QueueNo   int32     // A-031
	OrderName string    // the name it is called by
	OrderType string    // "Makan di sini" | "Bawa pulang" | "Ojol"
	Round     int32     // "Ronde 2"
	At        time.Time // sent / taken off
	Waiter    string    // who took the order
	Actor     string    // BATAL: who took it off ("oleh Dewi")
	Reason    string    // BATAL: "alasan: ..."
	Reprint   bool      // "CETAK ULANG" under the header
	Lines     []KitchenTicketLine
}

// KitchenTicketLine is one dish.
type KitchenTicketLine struct {
	Qty     int32
	Name    string
	Unit    string // printed only when it is not a plain portion
	Options []string
	Note    string
}

// QueueLabel is the queue number as the till shows it ("A-031").
func QueueLabel(n int32) string {
	if n <= 0 {
		return ""
	}
	return fmt.Sprintf("A-%03d", n)
}

// RenderKitchenTicket produces the ESC/POS bytes of one kitchen ticket.
// width is the paper's characters per line (normal size).
func RenderKitchenTicket(t KitchenTicket, width int) []byte {
	if width <= 0 {
		width = 32
	}
	half := width / 2 // characters per line at double size
	b := NewBuilder()
	b.AlignCenter()
	b.Line(strings.ToUpper(clip(t.Station, width)))
	if t.Reprint {
		b.Line("CETAK ULANG")
	}
	if t.Void {
		b.Line(rule(width, '='))
		b.DoubleSize().Bold(true).Line("BATAL").Bold(false).NormalSize()
		b.Line(rule(width, '='))
	}
	b.DoubleSize().Bold(true).Line(clip(headline(t), half)).Bold(false).NormalSize()
	var meta []string
	if !t.Void && t.Round > 0 {
		meta = append(meta, fmt.Sprintf("Ronde %d", t.Round))
	}
	if !t.At.IsZero() {
		meta = append(meta, t.At.Format("15:04"))
	}
	if t.Void {
		if t.Actor != "" {
			meta = append(meta, "oleh "+t.Actor)
		}
	} else if t.Waiter != "" {
		meta = append(meta, t.Waiter)
	}
	if len(meta) > 0 {
		b.Line(clip(strings.Join(meta, " - "), width))
	}
	b.AlignLeft()
	b.Line(rule(width, '-'))
	for _, l := range t.Lines {
		name := fmt.Sprintf("%dx %s", l.Qty, l.Name)
		if u := strings.TrimSpace(l.Unit); u != "" && !strings.EqualFold(u, "porsi") && !strings.EqualFold(u, "pcs") {
			name += " (" + u + ")"
		}
		b.Bold(true).size(0x01) // double height: dishes read from across a kitchen
		for _, part := range wrap(name, width) {
			b.Line(part)
		}
		b.NormalSize().Bold(false)
		for _, o := range l.Options {
			b.Line(clip("  - "+o, width))
		}
		if n := strings.TrimSpace(l.Note); n != "" {
			for _, part := range wrap("  * "+n, width) {
				b.Line(part)
			}
		}
	}
	if t.Void && strings.TrimSpace(t.Reason) != "" {
		for _, part := range wrap("alasan: "+strings.TrimSpace(t.Reason), width) {
			b.Line(part)
		}
	}
	b.Line(rule(width, '-'))
	b.AlignCenter()
	var foot []string
	if q := QueueLabel(t.QueueNo); q != "" {
		foot = append(foot, "#"+q)
	}
	if t.OrderName != "" {
		foot = append(foot, t.OrderName)
	}
	if !t.Void && t.OrderType != "" {
		foot = append(foot, t.OrderType)
	}
	if len(foot) > 0 {
		b.Line(clip(strings.Join(foot, " - "), width))
	}
	b.Feed(3).Cut()
	return b.Bytes()
}

// headline is the ticket's big line: the table, else the queue number and
// the order type ("A-032 Bawa pulang" reads as "A-032").
func headline(t KitchenTicket) string {
	if s := strings.TrimSpace(t.Table); s != "" {
		return "MEJA " + strings.ToUpper(s)
	}
	if q := QueueLabel(t.QueueNo); q != "" {
		return q
	}
	return strings.ToUpper(t.OrderType)
}

// wrap splits s into lines of at most width runes, at spaces where it can.
func wrap(s string, width int) []string {
	if width < 12 {
		return []string{clip(s, width)}
	}
	var out []string
	r := []rune(s)
	for len(r) > width {
		cut := width
		for i := width; i > width/2; i-- {
			if r[i] == ' ' {
				cut = i
				break
			}
		}
		out = append(out, strings.TrimRight(string(r[:cut]), " "))
		r = []rune("    " + strings.TrimLeft(string(r[cut:]), " "))
	}
	return append(out, string(r))
}
