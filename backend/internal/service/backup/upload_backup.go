package backup

import (
	"bytes"
	"compress/gzip"
	"context"
	"log/slog"
	"os"
	"path/filepath"
	"time"

	"connectrpc.com/connect"

	backupifacev1 "github.com/justmart/backend/gen/backup_iface/v1"
	"github.com/justmart/backend/internal/dbmigrate"
)

// UploadBackup stores an uploaded dump as a new backup (kind upload) after
// checking it: this engine's format, readable, schema not newer than this app.
func (s *Backups) UploadBackup(
	ctx context.Context,
	req *connect.Request[backupifacev1.UploadBackupRequest],
) (*connect.Response[backupifacev1.UploadBackupResponse], error) {
	content := req.Msg.Content
	if len(content) == 0 || len(content) > MaxUploadBytes {
		return nil, errInvalidFile("")
	}
	engine := s.engineName()
	isSQLite := bytes.HasPrefix(content, sqliteMagic)
	if isSQLite != (engine == "sqlite") {
		other := "postgres"
		if isSQLite {
			other = "sqlite"
		}
		return nil, errEngineMismatch("", other, engine)
	}

	s.runMu.Lock()
	defer s.runMu.Unlock()
	name, dir, now, err := s.newBackupDir(time.Now())
	if err != nil {
		return nil, connect.NewError(connect.CodeInternal, err)
	}
	committed := false
	defer func() {
		if !committed {
			_ = os.RemoveAll(dir)
		}
	}()

	var dump string
	if isSQLite {
		dump = filepath.Join(dir, sqliteDumpFileName)
		err = os.WriteFile(dump, content, 0o644)
	} else {
		// Store gzip like the app's own backups; a plain .sql is compressed.
		dump = filepath.Join(dir, dumpFileName)
		if len(content) > 2 && content[0] == 0x1f && content[1] == 0x8b {
			err = os.WriteFile(dump, content, 0o644)
		} else {
			var buf bytes.Buffer
			zw := gzip.NewWriter(&buf)
			_, _ = zw.Write(content)
			_ = zw.Close()
			err = os.WriteFile(dump, buf.Bytes(), 0o644)
		}
	}
	if err != nil {
		return nil, connect.NewError(connect.CodeInternal, err)
	}
	ver, err := inspectDump(dump, engine)
	if err != nil {
		slog.Warn("uploaded backup is not restorable", "error", err)
		return nil, errInvalidFile("")
	}
	if ver > dbmigrate.LatestVersion(engine) {
		return nil, errTooNew("", ver, dbmigrate.LatestVersion(engine))
	}
	info, _ := os.Stat(dump)
	if err := writeManifest(filepath.Join(dir, manifestFileName), manifest{
		CreatedAt:     now.Unix(),
		AppVersion:    s.AppVersion(),
		SchemaVersion: int32(ver),
		SizeBytes:     info.Size(),
		Kind:          kindUpload,
		CreatedBy:     s.callerName(ctx),
		Engine:        engine,
	}); err != nil {
		return nil, connect.NewError(connect.CodeInternal, err)
	}
	committed = true
	return connect.NewResponse(&backupifacev1.UploadBackupResponse{Backup: backupFromDir(dir, name)}), nil
}
