package printer_test

import (
	"bytes"
	"strings"
	"testing"

	qrcode "github.com/skip2/go-qrcode"
	"github.com/stretchr/testify/require"

	"github.com/justmart/backend/internal/printer"
)

// qrGrid is the module grid the library makes for s (quiet zone included):
// what the raster must reproduce, module for module.
func qrGrid(t *testing.T, s string) [][]bool {
	t.Helper()
	q, err := qrcode.New(s, qrcode.Medium)
	require.NoError(t, err)
	return q.Bitmap()
}

// The QR raster is the library's grid scaled up whole: every module a
// scale x scale block of dots, the code no wider than half the head, centred
// in a strip as wide as the paper. Checked on both papers.
// acceptance: LABEL-4
func TestQRBitmap_ScalesTheGridToThePaper(t *testing.T) {
	t.Parallel()
	for _, tc := range []struct {
		name  string
		paper int
	}{{"58mm", printer.Paper58Dots}, {"80mm", printer.Paper80Dots}} {
		t.Run(tc.name, func(t *testing.T) {
			grid := qrGrid(t, "SKU-00123")
			n := len(grid)
			bm, err := printer.QRBitmap("SKU-00123", tc.paper)
			require.NoError(t, err)
			require.True(t, bm.Valid())
			require.Equal(t, tc.paper, bm.Width, "the strip is as wide as the head")

			scale := bm.Height / n
			require.Equal(t, n*scale, bm.Height, "whole modules only")
			require.GreaterOrEqual(t, scale, printer.MinQRModuleDots)
			require.LessOrEqual(t, scale, printer.MaxQRModuleDots)
			require.LessOrEqual(t, bm.Height, printer.QRMaxWidth(tc.paper), "no wider than half the paper")

			left := (tc.paper - n*scale) / 2
			for y := 0; y < n; y++ {
				for x := 0; x < n; x++ {
					// the centre dot of each module carries the module's colour
					cx, cy := left+x*scale+scale/2, y*scale+scale/2
					require.Equal(t, grid[y][x], bm.At(cx, cy), "module (%d,%d)", x, y)
				}
			}
			// nothing printed outside the code (white either side)
			for y := 0; y < bm.Height; y++ {
				require.False(t, bm.At(left-1, y))
				require.False(t, bm.At(left+n*scale, y))
			}
		})
	}
}

// 80 mm paper gets the bigger code (easier to scan), never a smaller one.
func TestQRBitmap_BiggerOnWiderPaper(t *testing.T) {
	t.Parallel()
	a, err := printer.QRBitmap("SKU-00123", printer.Paper58Dots)
	require.NoError(t, err)
	b, err := printer.QRBitmap("SKU-00123", printer.Paper80Dots)
	require.NoError(t, err)
	require.Greater(t, b.Height, a.Height)
}

// A value too long for a readable module on the paper is refused, not
// printed with dots too small to scan.
func TestQRBitmap_RefusesWhatCannotPrintReadably(t *testing.T) {
	t.Parallel()
	_, err := printer.QRBitmap(strings.Repeat("ABCDEFGHIJ", 30), printer.Paper58Dots)
	require.ErrorIs(t, err, printer.ErrQRTooLarge)
}

// In QR mode a label carries the raster (GS v 0 with the paper's row bytes:
// 48 on 58 mm, 72 on 80 mm), the SKU as text, and no CODE128 command.
// acceptance: LABEL-4
func TestRenderLabels_QRModeSendsRasterNotBarcode(t *testing.T) {
	t.Parallel()
	for _, tc := range []struct {
		width, paper, rowBytes int
	}{{32, printer.Paper58Dots, 48}, {48, printer.Paper80Dots, 72}} {
		qr, err := printer.QRBitmap("SKU-00123", tc.paper)
		require.NoError(t, err)
		out := printer.RenderLabels(
			[]printer.LabelRun{{Label: sampleLabel(), Copies: 1, QR: qr}},
			printer.LabelSettings{Width: tc.width, Mode: printer.LabelQR},
		)
		require.Equal(t, 0, bytes.Count(out, []byte{0x1D, 'k', 73}), "no barcode in QR mode")
		head := []byte{0x1D, 'v', '0', 0, byte(tc.rowBytes), 0}
		require.Equal(t, (qr.Height+printer.RasterBandRows-1)/printer.RasterBandRows, bytes.Count(out, head),
			"one GS v 0 per 128-row band, %d bytes a row", tc.rowBytes)
		require.Contains(t, string(out), "SKU-00123")
		require.Contains(t, string(out), "Rp 12.500 / strip")
		require.Equal(t, 1, bytes.Count(out, []byte{0x1D, 'V', 1}))
	}
}

// One bulk job: every product's copies in order, one cut per label, each
// with its own name, price and code.
// acceptance: LABEL-5
func TestRenderLabels_ManyProductsOneStream(t *testing.T) {
	t.Parallel()
	a := printer.Label{Name: "Paracetamol", SKU: "PCT-1", UnitName: "strip", Price: 12500}
	b := printer.Label{Name: "Amoxicillin", SKU: "AMX-22", UnitName: "box", Price: 90000}
	out := printer.RenderLabels(
		[]printer.LabelRun{{Label: a, Copies: 2}, {Label: b, Copies: 3}, {Label: a, Copies: 0}},
		printer.LabelSettings{Width: 32},
	)
	s := string(out)
	require.Equal(t, 6, bytes.Count(out, []byte{0x1D, 'V', 1}), "2 + 3 + 1 (0 = 1) labels, one cut each")
	require.Equal(t, 6, bytes.Count(out, []byte{0x1D, 'k', 73}))
	require.Equal(t, 3, strings.Count(s, "Paracetamol"))
	require.Equal(t, 3, strings.Count(s, "Amoxicillin"))
	require.Equal(t, 3, strings.Count(s, "Rp 90.000 / box"))
	require.Less(t, strings.Index(s, "Paracetamol"), strings.Index(s, "Amoxicillin"), "in the order asked")
	require.True(t, bytes.HasSuffix(out, []byte{0x1B, 'a', 0}), "ends left-aligned")
}
