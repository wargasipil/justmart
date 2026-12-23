package backup

import (
	"connectrpc.com/connect"

	backupifacev1 "github.com/justmart/backend/gen/backup_iface/v1"
	"github.com/justmart/backend/internal/errs"
)

// The backup service's typed errors (docs/errors.md, card E5): the token stays
// the Connect message (Pengaturan ▸ Cadangan at /lama maps it); the detail is
// BackupServiceErr or a shared CommonErr. The restore's internal failures
// (safety backup, restore, rollback) are typed too: the owner must know which
// one happened and which backup to put back by hand, so they are not hidden
// behind a reference like other internal errors.

func backupErr(code connect.Code, token string, e *backupifacev1.BackupServiceErr) *connect.Error {
	return errs.New(code, token, e)
}

func errNotFound(name string) *connect.Error {
	return errs.NotFound("backup.not_found", "backup", name, name)
}

// errBadName: a name that cannot be a backup's (kept on InvalidArgument).
func errBadName(name string) *connect.Error {
	e := errNotFound(name)
	return errs.New(connect.CodeInvalidArgument, "backup.not_found", errs.CommonOf(e))
}

func errEngineMismatch(name, backupEngine, serverEngine string) *connect.Error {
	return backupErr(connect.CodeFailedPrecondition, "backup.engine_mismatch", &backupifacev1.BackupServiceErr{
		Error: &backupifacev1.BackupServiceErr_EngineMismatch{EngineMismatch: &backupifacev1.BackupEngineMismatchErr{
			Name: name, BackupEngine: backupEngine, ServerEngine: serverEngine,
		}},
	})
}

func errInvalidFile(name string) *connect.Error {
	return backupErr(connect.CodeInvalidArgument, "backup.invalid_file", &backupifacev1.BackupServiceErr{
		Error: &backupifacev1.BackupServiceErr_InvalidFile{InvalidFile: &backupifacev1.BackupInvalidFileErr{Name: name}},
	})
}

func errTooNew(name string, backupSchema, serverSchema int64) *connect.Error {
	return backupErr(connect.CodeFailedPrecondition, "backup.too_new", &backupifacev1.BackupServiceErr{
		Error: &backupifacev1.BackupServiceErr_TooNew{TooNew: &backupifacev1.BackupTooNewErr{
			Name: name, BackupSchema: backupSchema, ServerSchema: serverSchema,
		}},
	})
}

func errBusy() *connect.Error {
	return backupErr(connect.CodeAborted, "backup.busy", &backupifacev1.BackupServiceErr{
		Error: &backupifacev1.BackupServiceErr_Busy{Busy: &backupifacev1.BackupBusyErr{}},
	})
}

// errRestoreUnsupported: this deployment cannot restore in-app (reason is the
// restoreSupport token).
func errRestoreUnsupported(reason string) *connect.Error {
	e := &backupifacev1.BackupServiceErr{}
	switch reason {
	case "backup.restore_old_pg_tools":
		e.Error = &backupifacev1.BackupServiceErr_RestoreOldPgTools{RestoreOldPgTools: &backupifacev1.RestoreOldPgToolsErr{}}
	case "backup.restore_no_createdb":
		e.Error = &backupifacev1.BackupServiceErr_RestoreNoCreatedb{RestoreNoCreatedb: &backupifacev1.RestoreNoCreatedbErr{}}
	case "backup.restore_not_owner":
		e.Error = &backupifacev1.BackupServiceErr_RestoreNotOwner{RestoreNotOwner: &backupifacev1.RestoreNotOwnerErr{}}
	default:
		reason = "backup.restore_no_pg_tools"
		e.Error = &backupifacev1.BackupServiceErr_RestoreNoPgTools{RestoreNoPgTools: &backupifacev1.RestoreNoPgToolsErr{}}
	}
	return backupErr(connect.CodeFailedPrecondition, reason, e)
}
