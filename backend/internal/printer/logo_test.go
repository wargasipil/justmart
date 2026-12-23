package printer

import (
	"bytes"
	"image"
	"image/color"
	"image/png"
	"testing"

	"github.com/stretchr/testify/require"
)

// solid returns a w x h image filled with c.
func solid(w, h int, c color.Color) *image.RGBA {
	img := image.NewRGBA(image.Rect(0, 0, w, h))
	for y := 0; y < h; y++ {
		for x := 0; x < w; x++ {
			img.Set(x, y, c)
		}
	}
	return img
}

func pngBytes(t *testing.T, img image.Image) []byte {
	t.Helper()
	var buf bytes.Buffer
	require.NoError(t, png.Encode(&buf, img))
	return buf.Bytes()
}

func countBlack(bm Bitmap) int {
	n := 0
	for y := 0; y < bm.Height; y++ {
		for x := 0; x < bm.Width; x++ {
			if bm.At(x, y) {
				n++
			}
		}
	}
	return n
}

// The 1-bit conversion: fit to the paper (58 and 80 mm) keeping the shape,
// never scale up, cap a tall logo, trim the white margin, transparency is
// paper, grey dithers to a matching share of black dots, nothing to print is
// refused.
// acceptance: SET-15
func TestConvertLogo(t *testing.T) {
	t.Parallel()

	t.Run("wide logo fits the paper width, both papers", func(t *testing.T) {
		img := solid(1000, 250, color.Black)
		bm58, err := ConvertLogo(img, Paper58Dots)
		require.NoError(t, err)
		require.Equal(t, 384, bm58.Width)
		require.Equal(t, 96, bm58.Height) // 250 * 384/1000 = 96
		require.True(t, bm58.Valid())
		require.Equal(t, 384*96, countBlack(bm58), "solid black stays solid")

		bm80, err := ConvertLogo(img, Paper80Dots)
		require.NoError(t, err)
		require.Equal(t, 576, bm80.Width)
		require.Equal(t, 144, bm80.Height)
	})

	t.Run("small logo is not scaled up; odd width packs into whole bytes", func(t *testing.T) {
		bm, err := ConvertLogo(solid(101, 37, color.Black), Paper58Dots)
		require.NoError(t, err)
		require.Equal(t, 101, bm.Width)
		require.Equal(t, 37, bm.Height)
		require.Equal(t, 13, bm.RowBytes())
		require.Len(t, bm.Bits, 13*37)
		// The 3 padding bits at the end of each row stay white.
		require.Equal(t, byte(0xF8), bm.Bits[12])
	})

	t.Run("tall logo is capped at half the head width", func(t *testing.T) {
		bm, err := ConvertLogo(solid(200, 2000, color.Black), Paper58Dots)
		require.NoError(t, err)
		require.Equal(t, LogoMaxHeight(Paper58Dots), bm.Height)
		require.Equal(t, 192, bm.Height)
		require.Equal(t, 19, bm.Width) // 200 * 192/2000 = 19.2
		bm80, err := ConvertLogo(solid(200, 2000, color.Black), Paper80Dots)
		require.NoError(t, err)
		require.Equal(t, 288, bm80.Height)
	})

	t.Run("white margin trimmed, transparent background is paper", func(t *testing.T) {
		img := image.NewNRGBA(image.Rect(0, 0, 300, 300)) // fully transparent
		for y := 100; y < 150; y++ {
			for x := 50; x < 250; x++ {
				img.Set(x, y, color.Black)
			}
		}
		bm, err := ConvertLogo(img, Paper58Dots)
		require.NoError(t, err)
		require.Equal(t, 200, bm.Width)
		require.Equal(t, 50, bm.Height)
		require.Equal(t, 200*50, countBlack(bm))
	})

	t.Run("grey dithers to about its tone", func(t *testing.T) {
		bm, err := ConvertLogo(solid(200, 100, color.Gray{Y: 128}), Paper58Dots)
		require.NoError(t, err)
		share := float64(countBlack(bm)) / float64(200*100)
		require.InDelta(t, 0.5, share, 0.05, "50%% grey prints about half the dots")
		bm, err = ConvertLogo(solid(200, 100, color.Gray{Y: 64}), Paper58Dots)
		require.NoError(t, err)
		share = float64(countBlack(bm)) / float64(200*100)
		require.InDelta(t, 0.75, share, 0.05, "dark grey prints about 3/4 of the dots")
	})

	t.Run("blank image refused", func(t *testing.T) {
		_, err := ConvertLogo(solid(100, 100, color.White), Paper58Dots)
		require.ErrorIs(t, err, ErrLogoBlank)
		_, err = ConvertLogo(image.NewNRGBA(image.Rect(0, 0, 50, 50)), Paper80Dots)
		require.ErrorIs(t, err, ErrLogoBlank)
	})

	t.Run("decode: PNG and JPEG only, size limits", func(t *testing.T) {
		img, err := DecodeLogo(pngBytes(t, solid(10, 10, color.Black)))
		require.NoError(t, err)
		require.Equal(t, 10, img.Bounds().Dx())
		_, err = DecodeLogo([]byte("GIF89a not really"))
		require.ErrorIs(t, err, ErrLogoNotImage)
		_, err = DecodeLogo([]byte("<svg xmlns='http://www.w3.org/2000/svg'/>"))
		require.ErrorIs(t, err, ErrLogoNotImage)
		_, err = DecodeLogo(nil)
		require.ErrorIs(t, err, ErrLogoNotImage)
		_, err = DecodeLogo(make([]byte, MaxLogoUploadBytes+1))
		require.ErrorIs(t, err, ErrLogoTooLarge)
	})

	t.Run("preview PNG is the bitmap itself", func(t *testing.T) {
		bm, err := ConvertLogo(solid(16, 8, color.Black), Paper58Dots)
		require.NoError(t, err)
		back, err := png.Decode(bytes.NewReader(bm.PNG()))
		require.NoError(t, err)
		require.Equal(t, image.Rect(0, 0, 16, 8), back.Bounds())
		r, _, _, _ := back.At(3, 3).RGBA()
		require.Zero(t, r, "a black dot previews black")
	})
}

// The exact `GS v 0` bytes: header GS 'v' '0' m=0 xL xH yL yH then the rows;
// centred in the head width for 58 and 80 mm; an odd width; a tall image in
// bands; Render prints it above the header and leaves it out when unset.
// acceptance: SET-16
func TestRaster_GSv0Bytes(t *testing.T) {
	t.Parallel()

	t.Run("odd width, exact bytes", func(t *testing.T) {
		bm := newBitmap(10, 2) // 2 bytes per row
		bm.set(0, 0)
		bm.set(9, 0)
		bm.set(4, 1)
		b := &Builder{}
		b.Raster(bm)
		require.Equal(t, []byte{
			0x1D, 'v', '0', 0x00, 2, 0, 2, 0,
			0x80, 0x40, // row 0: dots 0 and 9
			0x08, 0x00, // row 1: dot 4
		}, b.Bytes())
	})

	t.Run("centred on 58 mm: 48 bytes per row", func(t *testing.T) {
		bm := newBitmap(8, 1)
		bm.Bits[0] = 0xFF
		c := bm.CenteredIn(Paper58Dots)
		require.Equal(t, 384, c.Width)
		b := &Builder{}
		b.Raster(c)
		out := b.Bytes()
		require.Equal(t, []byte{0x1D, 'v', '0', 0, 48, 0, 1, 0}, out[:8])
		row := out[8:]
		require.Len(t, row, 48)
		want := make([]byte, 48)
		// (384-8)/2 = 188 dots of white = 23 bytes + 4 bits.
		want[23], want[24] = 0x0F, 0xF0
		require.Equal(t, want, row)
	})

	t.Run("centred on 80 mm: 72 bytes per row", func(t *testing.T) {
		bm := newBitmap(576, 1)
		bm.Bits[0] = 0x80
		c := bm.CenteredIn(Paper80Dots)
		require.Equal(t, bm, c, "a full-width logo is not padded")
		b := &Builder{}
		b.Raster(c)
		require.Equal(t, []byte{0x1D, 'v', '0', 0, 72, 0, 1, 0}, b.Bytes()[:8])
		require.Len(t, b.Bytes(), 8+72)
	})

	t.Run("tall image goes out in bands", func(t *testing.T) {
		bm := newBitmap(16, 300)
		for y := 0; y < 300; y++ {
			bm.set(y%16, y)
		}
		b := &Builder{}
		b.Raster(bm)
		out := b.Bytes()
		// Bands of 128 + 128 + 44 rows, 2 bytes per row.
		require.Len(t, out, 3*8+300*2)
		require.Equal(t, []byte{0x1D, 'v', '0', 0, 2, 0, 128, 0}, out[0:8])
		second := 8 + 128*2
		require.Equal(t, []byte{0x1D, 'v', '0', 0, 2, 0, 128, 0}, out[second:second+8])
		third := second + 8 + 128*2
		require.Equal(t, []byte{0x1D, 'v', '0', 0, 2, 0, 44, 0}, out[third:third+8])
		// The bands carry the rows in order.
		require.Equal(t, bm.Bits[256*2:], out[third+8:])
	})

	t.Run("a capped logo prints whole", func(t *testing.T) {
		bm, err := ConvertLogo(solid(400, 4000, color.Black), Paper80Dots)
		require.NoError(t, err)
		require.Equal(t, 288, bm.Height)
		out := string(Render(Receipt{Total: 1000}, Settings{Width: 48, Logo: &bm}))
		require.Equal(t, 3, bytes.Count([]byte(out), []byte{0x1D, 'v', '0', 0, 72, 0}), "288 rows = bands of 128, 128, 32")
	})

	t.Run("Render: logo above the header, centred; none without one", func(t *testing.T) {
		bm := newBitmap(8, 1)
		bm.Bits[0] = 0xFF
		s := Settings{Width: 32, Header: []string{"TOKO SEHAT"}, Logo: &bm}
		out := Render(Receipt{Total: 1000}, s)
		raster := []byte{0x1D, 'v', '0', 0, 48, 0, 1, 0}
		at := bytes.Index(out, raster)
		require.Positive(t, at)
		require.Less(t, at, bytes.Index(out, []byte("TOKO SEHAT")), "the logo prints before the header")
		require.Equal(t, []byte{0x1B, 'a', 1}, out[at-3:at], "centred")

		plain := Render(Receipt{Total: 1000}, Settings{Width: 32, Header: []string{"TOKO SEHAT"}})
		require.NotContains(t, string(plain), "\x1dv0", "no logo, no raster")
		bad := Bitmap{Width: 8, Height: 2, Bits: []byte{1}}
		require.NotContains(t, string(Render(Receipt{}, Settings{Logo: &bad})), "\x1dv0", "a damaged stored logo is skipped")
	})

	require.Equal(t, Paper58Dots, PaperDotsForWidth(32))
	require.Equal(t, Paper80Dots, PaperDotsForWidth(48))
	require.Equal(t, Paper58Dots, PaperDotsForWidth(0))
}
