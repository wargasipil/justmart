package backup

import (
	"context"
	"os"
	"path/filepath"
	"strings"

	"connectrpc.com/connect"

	backupifacev1 "github.com/justmart/backend/gen/backup_iface/v1"
	"github.com/justmart/backend/internal/service/common"
)

// MaxUploadBytes caps an uploaded backup (the whole file rides in one request).
const MaxUploadBytes = 1 << 30

// DownloadBackup returns one backup's dump file.
func (s *Backups) DownloadBackup(
	_ context.Context,
	req *connect.Request[backupifacev1.DownloadBackupRequest],
) (*connect.Response[backupifacev1.DownloadBackupResponse], error) {
	name := req.Msg.Name
	if !backupNameRe.MatchString(name) {
		return nil, common.TokenError(connect.CodeInvalidArgument, "backup.not_found")
	}
	dump, _, err := dumpFile(filepath.Join(s.directory, name))
	if err != nil {
		return nil, common.TokenError(connect.CodeNotFound, "backup.not_found")
	}
	content, err := os.ReadFile(dump)
	if err != nil {
		return nil, connect.NewError(connect.CodeInternal, err)
	}
	base := filepath.Base(dump) // database.sqlite / database.sql.gz / database.sql
	ext := strings.TrimPrefix(base, "database")
	return connect.NewResponse(&backupifacev1.DownloadBackupResponse{
		FileName: "justmart_" + strings.TrimPrefix(name, "backup_") + ext,
		Content:  content,
	}), nil
}
