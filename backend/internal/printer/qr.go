package printer

// QR codes for product labels (card CF3), printed as a 1-bit raster with
// `GS v 0` like the receipt logo: every ESC/POS printer prints a raster,
// while the firmware's own QR command (GS ( k) is missing on many clones.
//
// The symbol is made by github.com/skip2/go-qrcode (a vetted encoder: a
// hand-made QR table prints a code that looks fine and scans as garbage);
// this file only scales its module grid to dots.

import (
	"errors"

	qrcode "github.com/skip2/go-qrcode"
)

// ErrQRTooLarge: the value needs a QR too dense to print readably on the
// paper (modules under MinQRModuleDots).
var ErrQRTooLarge = errors.New("value too long for a QR on this paper")

// MinQRModuleDots is the smallest module (one QR square) we print: 3 dots
// (0.375 mm at 203 dpi) is about the floor a phone camera or imager reads
// off thermal paper.
const MinQRModuleDots = 3

// MaxQRModuleDots keeps a short value from printing a needlessly big code.
const MaxQRModuleDots = 8

// QRMaxWidth is how wide the QR (quiet zone included) may be on the paper:
// half the head, like the logo's height cap: 192 dots (24 mm) on 58 mm
// paper, 288 dots (36 mm) on 80 mm.
func QRMaxWidth(paperDots int) int { return paperDots / 2 }

// QRBitmap encodes data (error correction M, 15%) and scales it to the
// largest whole module size that fits QRMaxWidth(paperDots), the 4-module
// quiet zone included, then centres it in a paperDots-wide strip so it
// prints centred whatever the printer does with ESC a on a raster.
func QRBitmap(data string, paperDots int) (Bitmap, error) {
	if paperDots <= 0 {
		paperDots = Paper58Dots
	}
	q, err := qrcode.New(data, qrcode.Medium)
	if err != nil {
		return Bitmap{}, err
	}
	grid := q.Bitmap() // quiet zone (4 modules a side) included
	n := len(grid)
	scale := min(MaxQRModuleDots, QRMaxWidth(paperDots)/n)
	if scale < MinQRModuleDots {
		return Bitmap{}, ErrQRTooLarge
	}
	bm := newBitmap(n*scale, n*scale)
	for y, row := range grid {
		for x, black := range row {
			if !black {
				continue
			}
			for dy := 0; dy < scale; dy++ {
				for dx := 0; dx < scale; dx++ {
					bm.set(x*scale+dx, y*scale+dy)
				}
			}
		}
	}
	return bm.CenteredIn(paperDots), nil
}
