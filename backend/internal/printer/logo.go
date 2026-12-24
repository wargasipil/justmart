package printer

// The shop's receipt logo (card CF1): an uploaded PNG/JPEG turned into the
// 1-bit image a thermal printer prints with ESC/POS raster `GS v 0`.
//
// The conversion happens once, at upload, for both paper widths; the result
// is what the database stores, what the Pengaturan preview shows and what
// every receipt prints, so the preview can never differ from the paper.

import (
	"bytes"
	"errors"
	"image"
	"image/color"
	"image/draw"
	_ "image/jpeg" // registers the JPEG decoder for image.Decode
	"image/png"
)

// Print-head widths in dots (8 dots/mm at 203 dpi): 48 mm printable on 58 mm
// paper, 72 mm on 80 mm paper.
const (
	Paper58Dots = 384
	Paper80Dots = 576
)

// PaperDotsForWidth maps the receipt width in characters (32 = 58 mm, 48 =
// 80 mm, see SettingsService.SetReceiptWidth) to the head's width in dots.
func PaperDotsForWidth(chars int) int {
	if chars > 40 {
		return Paper80Dots
	}
	return Paper58Dots
}

// PaperMMForWidth maps the receipt width in characters to the paper's width
// in millimetres (32 -> 58, 48 -> 80): what a person reads on the roll.
func PaperMMForWidth(chars int) int {
	if chars > 40 {
		return 80
	}
	return 58
}

// LogoMaxHeight caps a logo's height at half the head width, so a square or
// tall logo does not eat paper on every receipt: 192 dots (24 mm) on 58 mm,
// 288 dots (36 mm) on 80 mm.
func LogoMaxHeight(paperDots int) int { return paperDots / 2 }

// Upload limits. MaxLogoUploadBytes is what Pengaturan shows the owner;
// MaxLogoPixels stops a small file that decodes into a huge image.
const (
	MaxLogoUploadBytes = 2 << 20 // 2 MiB
	MaxLogoPixels      = 25_000_000
)

// Errors of DecodeLogo; the settings service turns them into tokens.
var (
	ErrLogoNotImage = errors.New("not a PNG or JPEG image")
	ErrLogoTooLarge = errors.New("image too large")
	ErrLogoBlank    = errors.New("image has nothing to print")
)

// Bitmap is a 1-bit image, row-major, (Width+7)/8 bytes per row, the most
// significant bit the leftmost dot, 1 = black (printed). Padding bits at the
// end of a row are 0. The same layout `GS v 0` sends.
type Bitmap struct {
	Width  int
	Height int
	Bits   []byte
}

// RowBytes is the number of bytes one row takes.
func (bm Bitmap) RowBytes() int { return (bm.Width + 7) / 8 }

// At reports whether dot (x, y) is black.
func (bm Bitmap) At(x, y int) bool {
	return bm.Bits[y*bm.RowBytes()+x/8]&(0x80>>(x%8)) != 0
}

func (bm *Bitmap) set(x, y int) {
	bm.Bits[y*bm.RowBytes()+x/8] |= 0x80 >> (x % 8)
}

func newBitmap(w, h int) Bitmap {
	return Bitmap{Width: w, Height: h, Bits: make([]byte, ((w+7)/8)*h)}
}

// Valid reports whether Bits matches Width and Height (a stored row read back).
func (bm Bitmap) Valid() bool {
	return bm.Width > 0 && bm.Height > 0 && len(bm.Bits) == bm.RowBytes()*bm.Height
}

// Blank reports whether no dot is black.
func (bm Bitmap) Blank() bool {
	for _, b := range bm.Bits {
		if b != 0 {
			return false
		}
	}
	return true
}

// CenteredIn returns the bitmap placed in the middle of a paperDots-wide
// strip (white either side), so the logo prints centred whether or not the
// printer applies ESC a justification to raster images (many clones ignore
// it). A bitmap at least that wide is returned as is.
func (bm Bitmap) CenteredIn(paperDots int) Bitmap {
	if bm.Width >= paperDots {
		return bm
	}
	out := newBitmap(paperDots, bm.Height)
	left := (paperDots - bm.Width) / 2
	for y := 0; y < bm.Height; y++ {
		for x := 0; x < bm.Width; x++ {
			if bm.At(x, y) {
				out.set(left+x, y)
			}
		}
	}
	return out
}

// PNG encodes the bitmap as a black-and-white PNG (the Pengaturan preview).
func (bm Bitmap) PNG() []byte {
	img := image.NewPaletted(image.Rect(0, 0, bm.Width, bm.Height), color.Palette{color.White, color.Black})
	for y := 0; y < bm.Height; y++ {
		for x := 0; x < bm.Width; x++ {
			if bm.At(x, y) {
				img.SetColorIndex(x, y, 1)
			}
		}
	}
	var buf bytes.Buffer
	_ = png.Encode(&buf, img) // encoding an in-memory paletted image cannot fail
	return buf.Bytes()
}

// DecodeLogo reads an uploaded PNG or JPEG. The format is sniffed from the
// bytes, never taken from a file name or content type.
func DecodeLogo(data []byte) (image.Image, error) {
	if len(data) > MaxLogoUploadBytes {
		return nil, ErrLogoTooLarge
	}
	cfg, format, err := image.DecodeConfig(bytes.NewReader(data))
	if err != nil || (format != "png" && format != "jpeg") {
		return nil, ErrLogoNotImage
	}
	if cfg.Width <= 0 || cfg.Height <= 0 {
		return nil, ErrLogoNotImage
	}
	if int64(cfg.Width)*int64(cfg.Height) > MaxLogoPixels {
		return nil, ErrLogoTooLarge
	}
	img, _, err := image.Decode(bytes.NewReader(data))
	if err != nil {
		return nil, ErrLogoNotImage
	}
	return img, nil
}

// ConvertLogo turns an image into the 1-bit logo for one paper width:
// transparency becomes white paper, the white margin around the drawing is
// trimmed, the rest is scaled down (never up) to fit at most paperDots wide
// and LogoMaxHeight(paperDots) tall keeping its shape, and grey turns into
// Floyd-Steinberg dither so photos and gradients stay readable. ErrLogoBlank
// when nothing is left to print.
func ConvertLogo(img image.Image, paperDots int) (Bitmap, error) {
	gray := toGray(img)
	gray = trimWhite(gray)
	if gray == nil {
		return Bitmap{}, ErrLogoBlank
	}
	w, h := fitSize(gray.w, gray.h, paperDots, LogoMaxHeight(paperDots))
	scaled := gray.resize(w, h)
	bm := scaled.dither()
	if bm.Blank() {
		return Bitmap{}, ErrLogoBlank
	}
	return bm, nil
}

// fitSize scales (w, h) down to fit (maxW, maxH), keeping the aspect ratio and
// never scaling up; each side is at least 1.
func fitSize(w, h, maxW, maxH int) (int, int) {
	if w <= maxW && h <= maxH {
		return w, h
	}
	// Scale by the tighter of the two limits (integer math, rounded).
	if w*maxH >= h*maxW { // width-bound
		nh := (h*maxW + w/2) / w
		return maxW, max(nh, 1)
	}
	nw := (w*maxH + h/2) / h
	return max(nw, 1), maxH
}

// grayImg is a luminance image, 0 = black, 1 = white paper.
type grayImg struct {
	w, h int
	px   []float64
}

func toGray(img image.Image) *grayImg {
	b := img.Bounds()
	// Draw onto white so a transparent PNG's background prints as paper.
	rgba := image.NewRGBA(image.Rect(0, 0, b.Dx(), b.Dy()))
	draw.Draw(rgba, rgba.Bounds(), image.NewUniform(color.White), image.Point{}, draw.Src)
	draw.Draw(rgba, rgba.Bounds(), img, b.Min, draw.Over)
	g := &grayImg{w: b.Dx(), h: b.Dy(), px: make([]float64, b.Dx()*b.Dy())}
	for i := range g.px {
		r, gg, bb := rgba.Pix[i*4], rgba.Pix[i*4+1], rgba.Pix[i*4+2]
		// Rec. 601 luma.
		g.px[i] = (0.299*float64(r) + 0.587*float64(gg) + 0.114*float64(bb)) / 255
	}
	return g
}

// whiteCut is the luminance above which a margin pixel counts as paper.
const whiteCut = 0.94

// trimWhite crops the near-white border; nil when the image is all white.
func trimWhite(g *grayImg) *grayImg {
	minX, minY, maxX, maxY := g.w, g.h, -1, -1
	for y := 0; y < g.h; y++ {
		for x := 0; x < g.w; x++ {
			if g.px[y*g.w+x] < whiteCut {
				minX, maxX = min(minX, x), max(maxX, x)
				minY, maxY = min(minY, y), max(maxY, y)
			}
		}
	}
	if maxX < 0 {
		return nil
	}
	if minX == 0 && minY == 0 && maxX == g.w-1 && maxY == g.h-1 {
		return g
	}
	out := &grayImg{w: maxX - minX + 1, h: maxY - minY + 1}
	out.px = make([]float64, out.w*out.h)
	for y := 0; y < out.h; y++ {
		copy(out.px[y*out.w:(y+1)*out.w], g.px[(minY+y)*g.w+minX:(minY+y)*g.w+maxX+1])
	}
	return out
}

// resize scales with an area average (every source pixel counts toward the
// destination pixel it falls in), which keeps thin lines from vanishing on a
// big shrink. Only ever called to shrink or keep the size.
func (g *grayImg) resize(w, h int) *grayImg {
	if w == g.w && h == g.h {
		return g
	}
	out := &grayImg{w: w, h: h, px: make([]float64, w*h)}
	sx := float64(g.w) / float64(w)
	sy := float64(g.h) / float64(h)
	for y := 0; y < h; y++ {
		y0, y1 := float64(y)*sy, float64(y+1)*sy
		for x := 0; x < w; x++ {
			x0, x1 := float64(x)*sx, float64(x+1)*sx
			var sum, area float64
			for iy := int(y0); iy < g.h && float64(iy) < y1; iy++ {
				fy := min(float64(iy+1), y1) - max(float64(iy), y0)
				for ix := int(x0); ix < g.w && float64(ix) < x1; ix++ {
					fx := min(float64(ix+1), x1) - max(float64(ix), x0)
					a := fx * fy
					sum += g.px[iy*g.w+ix] * a
					area += a
				}
			}
			if area > 0 {
				out.px[y*w+x] = sum / area
			} else {
				out.px[y*w+x] = 1
			}
		}
	}
	return out
}

// dither thresholds at mid-grey with Floyd-Steinberg error diffusion: pure
// black and white stay exact, grey becomes a dot pattern of the same tone.
func (g *grayImg) dither() Bitmap {
	px := make([]float64, len(g.px))
	copy(px, g.px)
	bm := newBitmap(g.w, g.h)
	for y := 0; y < g.h; y++ {
		for x := 0; x < g.w; x++ {
			i := y*g.w + x
			old := px[i]
			var nv float64
			if old < 0.5 {
				bm.set(x, y)
			} else {
				nv = 1
			}
			e := old - nv
			if x+1 < g.w {
				px[i+1] += e * 7 / 16
			}
			if y+1 < g.h {
				if x > 0 {
					px[i+g.w-1] += e * 3 / 16
				}
				px[i+g.w] += e * 5 / 16
				if x+1 < g.w {
					px[i+g.w+1] += e * 1 / 16
				}
			}
		}
	}
	return bm
}
