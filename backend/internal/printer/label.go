package printer

import "strings"

// MaxLabelCopies bounds a single PrintProductLabel call. A label printer is
// slow and a typo in the copies box ("100" for "10") is otherwise unstoppable
// once the bytes are on the wire — there is no cancel path through the
// connector.
const MaxLabelCopies = 100

// Label is the rendering-ready view of one product barcode label. The caller
// denormalizes the unit name / price before handing it in (the printer package
// does NOT touch the DB).
type Label struct {
	Name     string // product name; wrapped to the paper width
	SKU      string // barcode payload AND the human-readable line under it
	UnitName string // selling unit the price belongs to (e.g. "strip")
	Price    int64  // that unit's sell price, minor currency units
}

// LabelSettings collects the paper/appearance knobs. Zero values are filled in
// by normalize so callers can pass an empty struct in tests.
type LabelSettings struct {
	Width         int  // characters per line (32 = 58mm, 48 = 80mm)
	Copies        int  // how many identical labels; <=0 means 1
	BarcodeHeight byte // bar height in dots
	BarcodeWidth  byte // narrow-module width
	Mode          LabelMode
}

// LabelMode is how the label's code is drawn: a CODE128 barcode (the
// default, any scanner) or a QR code (2D scanners only). Both carry the SKU.
type LabelMode int

const (
	LabelBarcode LabelMode = iota
	LabelQR
)

// MaxLabelsPerJob caps one bulk label job (PrintProductLabels and the A4
// sheet in the browser, which says so in its dialog): every label is a cut
// on a slow printer with no cancel path, so a run this long is refused
// rather than trimmed.
const MaxLabelsPerJob = 300

func (s *LabelSettings) normalize() {
	if s.Width <= 0 {
		s.Width = 32
	}
	if s.Copies <= 0 {
		s.Copies = 1
	}
	if s.Copies > MaxLabelCopies {
		s.Copies = MaxLabelCopies
	}
	if s.BarcodeHeight == 0 {
		// The firmware default (162 dots) is over 2cm and swamps a shelf label.
		s.BarcodeHeight = 70
	}
	if s.BarcodeWidth == 0 {
		s.BarcodeWidth = MinModuleWidth
	}
}

// Module-width bounds for GS w. Epson-compatible firmware accepts 2-6; above 4
// a label-sized barcode is pointlessly wide, so we never pick more.
const (
	MinModuleWidth byte = 2
	MaxModuleWidth byte = 4
)

// dotsPerChar is the Font A cell width on a 203dpi thermal head, which is what
// makes the configured character width (32 = 58mm, 48 = 80mm) convertible to
// printable dots.
const dotsPerChar = 12

// PaperDots converts a configured character width to printable dots.
func PaperDots(widthChars int) int {
	if widthChars <= 0 {
		widthChars = 32
	}
	return widthChars * dotsPerChar
}

// symbolModules is the module count of a CODE128 symbol carrying n characters:
// start(11) + 11n + check(11) + stop(13).
func symbolModules(n int) int { return 35 + 11*n }

// quietZoneModules is the 10-module margin CODE128 requires on each side.
const quietZoneModules = 20

// FitModuleWidth picks the widest bar width whose CODE128 symbol still fits
// `paperDots`, preferring one that also leaves the required quiet zone. A wider
// module scans more reliably, so this maximizes rather than minimizes.
//
// ok=false means the data cannot be printed scannably at any supported width —
// the caller MUST refuse. Printing anyway is the worst outcome available: the
// printer silently truncates the symbol, producing a label that looks correct
// and scans as nothing (or, worse, as a different code).
func FitModuleWidth(dataLen, paperDots int) (width byte, ok bool) {
	sym := symbolModules(dataLen)
	// Preferred: symbol + full quiet zone.
	for w := MaxModuleWidth; w >= MinModuleWidth; w-- {
		if int(w)*(sym+quietZoneModules) <= paperDots {
			return w, true
		}
	}
	// Acceptable: the symbol itself fits. The label is centered, so the physical
	// paper margin beyond the printable area supplies some quiet zone.
	for w := MaxModuleWidth; w >= MinModuleWidth; w-- {
		if int(w)*sym <= paperDots {
			return w, true
		}
	}
	return MinModuleWidth, false
}

// RenderLabel produces the ESC/POS byte stream for `s.Copies` identical labels:
// product name, a CODE128 barcode of the SKU with the SKU printed under it, and
// the chosen unit's price. Each copy is cut separately so they tear apart.
//
// The caller must have checked Code128Encodable(l.SKU) — RenderLabel assumes a
// printable-ASCII SKU and does not validate.
func RenderLabel(l Label, s LabelSettings) []byte {
	s.normalize()
	return RenderLabels([]LabelRun{{Label: l, Copies: s.Copies, BarcodeWidth: s.BarcodeWidth}}, s)
}

// LabelRun is one product's share of a label job: the label and how many
// copies of it. BarcodeWidth is that SKU's own module width (FitModuleWidth),
// 0 = the job's; QR is the label's QR raster (QRBitmap), needed in LabelQR.
type LabelRun struct {
	Label        Label
	Copies       int
	BarcodeWidth byte
	QR           Bitmap
}

// RenderLabels produces ONE ESC/POS stream for many products' labels (the
// products list's bulk print): every run's copies one after the other, each
// label cut on its own. s.Copies is ignored (each run carries its count, at
// least 1); s.Mode picks a CODE128 barcode or the run's QR raster. The caller
// caps the total (MaxLabelsPerJob) and checks each SKU, as for RenderLabel.
func RenderLabels(runs []LabelRun, s LabelSettings) []byte {
	s.normalize()
	b := NewBuilder()
	for _, r := range runs {
		bw := r.BarcodeWidth
		if bw == 0 {
			bw = s.BarcodeWidth
		}
		for i := 0; i < max(1, r.Copies); i++ {
			renderOneLabel(b, r, bw, s)
		}
	}
	// Leave the printer left-aligned so a following job (a receipt) is not
	// silently centered by our trailing state.
	b.AlignLeft()
	return b.Bytes()
}

func renderOneLabel(b *Builder, r LabelRun, barWidth byte, s LabelSettings) {
	l := r.Label
	b.AlignCenter()

	// Name, bold, wrapped. Long names are the norm ("Paracetamol 500mg
	// tablet"), so wrapping rather than truncating keeps the label readable.
	b.Bold(true)
	for _, line := range wrapText(l.Name, s.Width) {
		b.Line(line)
	}
	b.Bold(false)

	b.Feed(1)
	if s.Mode == LabelQR {
		// The QR as a raster (GS v 0 works on every ESC/POS printer, the
		// firmware's own QR command does not), centred in the bitmap itself,
		// then the SKU as text: a scanner failure still leaves it typeable.
		b.Raster(r.QR)
		b.Line(l.SKU)
	} else {
		// Barcode with the SKU as its own human-readable line, so a scanner
		// failure still leaves the code typeable at the till.
		b.BarcodeHeight(s.BarcodeHeight)
		b.BarcodeWidth(barWidth)
		b.BarcodeHRI(HRIBelow)
		b.Code128(l.SKU)
	}
	b.Feed(1)

	// Price, double-size: it is what a customer reads from a shelf.
	priceLine := formatIDR(l.Price)
	if l.UnitName != "" {
		priceLine += " / " + l.UnitName
	}
	b.DoubleSize().Bold(true).Line(priceLine).Bold(false).NormalSize()

	b.Feed(3)
	b.Cut()
}

// wrapText breaks s into lines of at most width characters, splitting on spaces
// and hard-breaking any single word longer than the line. Returns at least one
// (possibly empty) line so the caller always prints something.
func wrapText(s string, width int) []string {
	if width <= 0 {
		return []string{s}
	}
	words := strings.Fields(s)
	if len(words) == 0 {
		return []string{""}
	}
	var out []string
	cur := ""
	for _, w := range words {
		// A word that cannot fit on its own line is chopped into width-sized
		// pieces rather than overflowing the paper.
		for len(w) > width {
			if cur != "" {
				out = append(out, cur)
				cur = ""
			}
			out = append(out, w[:width])
			w = w[width:]
		}
		switch {
		case cur == "":
			cur = w
		case len(cur)+1+len(w) <= width:
			cur += " " + w
		default:
			out = append(out, cur)
			cur = w
		}
	}
	if cur != "" {
		out = append(out, cur)
	}
	return out
}
