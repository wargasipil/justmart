// Package winicon reads the icon a Windows program carries: the RT_GROUP_ICON
// resource of a PE image (justmart.exe) or of the COFF object go-winres makes
// (cmd/<app>/rsrc_windows_amd64.syso, which the Go linker puts into every
// GOOS=windows GOARCH=amd64 build of that package). Tests use it to prove the
// built programs show the Justmart icon in Explorer, the taskbar and shortcuts.
package winicon

import (
	"bytes"
	"debug/pe"
	"encoding/binary"
	"errors"
	"fmt"
	"io"
)

const (
	rtIcon      = 3
	rtGroupIcon = 14
)

// Frame is one image of an icon: its edge in pixels and its bytes (a PNG for
// every frame Justmart's icon has).
type Frame struct {
	Size int
	Data []byte
}

// Read returns the frames of the first icon group in a PE image or a COFF
// object, in the group's order. An image with no icon is an error.
func Read(r io.ReaderAt) ([]Frame, error) {
	f, err := pe.NewFile(r)
	if err != nil {
		return nil, err
	}
	defer f.Close()
	sect := f.Section(".rsrc")
	if sect == nil {
		// go-winres names the object's section ".rsrc$01".
		for _, s := range f.Sections {
			if len(s.Name) >= 5 && s.Name[:5] == ".rsrc" {
				sect = s
				break
			}
		}
	}
	if sect == nil {
		return nil, errors.New("no resource section")
	}
	data, err := sect.Data()
	if err != nil {
		return nil, err
	}
	// In a linked image a data entry holds an RVA; in an object it holds the
	// offset in the section (a relocation adds the section's RVA at link time).
	base := uint32(0)
	if f.OptionalHeader != nil {
		base = sect.VirtualAddress
	}
	res := resources{data: data, base: base}

	groups, err := res.leaves(rtGroupIcon)
	if err != nil {
		return nil, err
	}
	if len(groups) == 0 {
		return nil, errors.New("no icon group")
	}
	icons, err := res.leaves(rtIcon)
	if err != nil {
		return nil, err
	}
	byID := map[uint32][]byte{}
	for _, l := range icons {
		byID[l.id] = l.data
	}
	g := groups[0].data
	if len(g) < 6 {
		return nil, errors.New("short icon group")
	}
	n := int(binary.LittleEndian.Uint16(g[4:]))
	if len(g) < 6+14*n {
		return nil, errors.New("short icon group")
	}
	frames := make([]Frame, 0, n)
	for i := 0; i < n; i++ {
		e := g[6+14*i:]
		size := int(e[0])
		if size == 0 {
			size = 256
		}
		id := uint32(binary.LittleEndian.Uint16(e[12:]))
		img, ok := byID[id]
		if !ok {
			return nil, fmt.Errorf("icon %d of the group is missing", id)
		}
		frames = append(frames, Frame{Size: size, Data: img})
	}
	return frames, nil
}

// ReadICO returns the frames of a .ico file, in file order.
func ReadICO(b []byte) ([]Frame, error) {
	if len(b) < 6 || binary.LittleEndian.Uint16(b[2:]) != 1 {
		return nil, errors.New("not an icon file")
	}
	n := int(binary.LittleEndian.Uint16(b[4:]))
	frames := make([]Frame, 0, n)
	for i := 0; i < n; i++ {
		e := b[6+16*i:]
		size := int(e[0])
		if size == 0 {
			size = 256
		}
		ln := binary.LittleEndian.Uint32(e[8:])
		off := binary.LittleEndian.Uint32(e[12:])
		if uint64(off)+uint64(ln) > uint64(len(b)) {
			return nil, errors.New("icon frame past the end of the file")
		}
		frames = append(frames, Frame{Size: size, Data: b[off : off+ln]})
	}
	return frames, nil
}

// IsPNG reports whether a frame's bytes are a PNG image.
func IsPNG(b []byte) bool { return bytes.HasPrefix(b, []byte("\x89PNG\r\n\x1a\n")) }

type resources struct {
	data []byte
	base uint32
}

type leaf struct {
	id   uint32
	data []byte
}

// entries reads the entries of the resource directory at off.
func (r resources) entries(off uint32) ([][2]uint32, error) {
	if uint64(off)+16 > uint64(len(r.data)) {
		return nil, errors.New("resource directory out of range")
	}
	d := r.data[off:]
	n := int(binary.LittleEndian.Uint16(d[12:])) + int(binary.LittleEndian.Uint16(d[14:]))
	if uint64(off)+16+8*uint64(n) > uint64(len(r.data)) {
		return nil, errors.New("resource directory out of range")
	}
	out := make([][2]uint32, n)
	for i := range out {
		e := d[16+8*i:]
		out[i] = [2]uint32{binary.LittleEndian.Uint32(e), binary.LittleEndian.Uint32(e[4:])}
	}
	return out, nil
}

// leaves returns every resource of one type (id = the resource's id; its first
// language wins).
func (r resources) leaves(typ uint32) ([]leaf, error) {
	top, err := r.entries(0)
	if err != nil {
		return nil, err
	}
	var out []leaf
	for _, t := range top {
		if t[0] != typ || t[1]&0x80000000 == 0 {
			continue
		}
		names, err := r.entries(t[1] &^ 0x80000000)
		if err != nil {
			return nil, err
		}
		for _, nm := range names {
			off := nm[1]
			for off&0x80000000 != 0 { // language level
				langs, err := r.entries(off &^ 0x80000000)
				if err != nil {
					return nil, err
				}
				if len(langs) == 0 {
					return nil, errors.New("empty resource")
				}
				off = langs[0][1]
			}
			if uint64(off)+16 > uint64(len(r.data)) {
				return nil, errors.New("resource entry out of range")
			}
			rva := binary.LittleEndian.Uint32(r.data[off:])
			size := binary.LittleEndian.Uint32(r.data[off+4:])
			start := uint64(rva) - uint64(r.base)
			if rva < r.base || start+uint64(size) > uint64(len(r.data)) {
				return nil, errors.New("resource data out of range")
			}
			out = append(out, leaf{id: nm[0] &^ 0x80000000, data: r.data[start : start+uint64(size)]})
		}
	}
	return out, nil
}
