package backup

import (
	"bufio"
	"bytes"
	"compress/gzip"
	"database/sql"
	"errors"
	"fmt"
	"io"
	"os"
	"strconv"
	"strings"

	_ "github.com/glebarez/go-sqlite" // pure-Go "sqlite" database/sql driver
)

// errInvalidBackup: the file is not a readable Justmart backup.
var errInvalidBackup = errors.New("not a readable justmart backup")

var sqliteMagic = []byte("SQLite format 3\x00")

// inspectDump reads a dump's engine-independent facts: the schema version it
// is at (max applied goose version inside it). It also proves the file is
// readable: a SQLite file passes quick_check, a Postgres dump is a pg_dump
// plain-SQL file (gzip or not) with a goose_db_version table.
func inspectDump(path, engine string) (int64, error) {
	if engine == "sqlite" {
		return inspectSQLite(path)
	}
	return inspectPostgresDump(path)
}

func inspectSQLite(path string) (int64, error) {
	f, err := os.Open(path)
	if err != nil {
		return 0, err
	}
	head := make([]byte, len(sqliteMagic))
	_, rerr := io.ReadFull(f, head)
	f.Close()
	if rerr != nil || !bytes.Equal(head, sqliteMagic) {
		return 0, errInvalidBackup
	}
	// query_only: inspecting must never write to the file.
	conn, err := sql.Open("sqlite", path+"?_pragma=query_only(1)")
	if err != nil {
		return 0, err
	}
	defer conn.Close()
	var check string
	if err := conn.QueryRow(`PRAGMA quick_check`).Scan(&check); err != nil || check != "ok" {
		return 0, fmt.Errorf("%w: quick_check %q %v", errInvalidBackup, check, err)
	}
	var v sql.NullInt64
	if err := conn.QueryRow(
		`SELECT MAX(version_id) FROM goose_db_version WHERE is_applied`,
	).Scan(&v); err != nil || !v.Valid {
		return 0, fmt.Errorf("%w: no goose_db_version", errInvalidBackup)
	}
	return v.Int64, nil
}

// openDump opens a pg_dump plain-SQL file, transparently gunzipping.
func openDump(path string) (io.ReadCloser, error) {
	f, err := os.Open(path)
	if err != nil {
		return nil, err
	}
	br := bufio.NewReader(f)
	magic, _ := br.Peek(2)
	if len(magic) == 2 && magic[0] == 0x1f && magic[1] == 0x8b {
		gz, gerr := gzip.NewReader(br)
		if gerr != nil {
			f.Close()
			return nil, errInvalidBackup
		}
		return struct {
			io.Reader
			io.Closer
		}{gz, f}, nil
	}
	return struct {
		io.Reader
		io.Closer
	}{br, f}, nil
}

func inspectPostgresDump(path string) (int64, error) {
	r, err := openDump(path)
	if err != nil {
		return 0, err
	}
	defer r.Close()
	sc := bufio.NewScanner(r)
	sc.Buffer(make([]byte, 64*1024), 16*1024*1024)
	sawHeader := false
	lines := 0
	var max int64 = -1
	for sc.Scan() {
		line := sc.Text()
		lines++
		if lines <= 20 && strings.Contains(line, "PostgreSQL database dump") {
			sawHeader = true
		}
		if lines == 20 && !sawHeader {
			return 0, errInvalidBackup
		}
		if !strings.HasPrefix(line, "COPY ") || !strings.Contains(line, "goose_db_version (") {
			continue
		}
		cols := strings.Split(line[strings.Index(line, "(")+1:strings.Index(line, ")")], ",")
		vi, ai := -1, -1
		for i, c := range cols {
			switch strings.TrimSpace(c) {
			case "version_id":
				vi = i
			case "is_applied":
				ai = i
			}
		}
		for sc.Scan() {
			row := sc.Text()
			if row == `\.` {
				break
			}
			f := strings.Split(row, "\t")
			if vi < 0 || vi >= len(f) {
				continue
			}
			if ai >= 0 && ai < len(f) && f[ai] != "t" {
				continue
			}
			if v, perr := strconv.ParseInt(f[vi], 10, 64); perr == nil && v > max {
				max = v
			}
		}
	}
	if err := sc.Err(); err != nil {
		return 0, fmt.Errorf("%w: %v", errInvalidBackup, err)
	}
	if !sawHeader || max < 0 {
		return 0, errInvalidBackup
	}
	return max, nil
}
