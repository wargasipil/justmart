package backup

import (
	"bufio"
	"context"
	"fmt"
	"os"
	"path/filepath"
	"regexp"
	"strconv"
	"strings"
	"time"

	backupifacev1 "github.com/justmart/backend/gen/backup_iface/v1"
	"github.com/justmart/backend/internal/auth"
	"github.com/justmart/backend/internal/model"
	"github.com/justmart/backend/internal/service/common"
)

// backupNameRe matches a per-timestamp directory name. The same regex
// validates every `name` argument, refusing `..`, slashes, anything else.
var backupNameRe = regexp.MustCompile(`^backup_\d{4}-\d{2}-\d{2}_\d{6}$`)

const (
	dumpFileName       = "database.sql.gz" // Postgres: pg_dump --compress=6 output
	plainDumpFileName  = "database.sql"    // Postgres: the Windows .bat writes it uncompressed
	sqliteDumpFileName = "database.sqlite" // SQLite: VACUUM INTO snapshot
	manifestFileName   = "manifest.txt"
)

// Manifest kinds (manifest.txt `kind=`). A manifest without the line is a
// backup from before kinds existed and reads as manual: never pruned.
const (
	kindManual     = "manual"
	kindAuto       = "auto"
	kindPreRestore = "pre_restore"
	kindUpload     = "upload"
	kindPreUpgrade = "pre_upgrade"
)

func kindToProto(k string) backupifacev1.BackupKind {
	switch k {
	case kindAuto:
		return backupifacev1.BackupKind_BACKUP_KIND_AUTO
	case kindPreRestore:
		return backupifacev1.BackupKind_BACKUP_KIND_PRE_RESTORE
	case kindUpload:
		return backupifacev1.BackupKind_BACKUP_KIND_UPLOAD
	case kindPreUpgrade:
		return backupifacev1.BackupKind_BACKUP_KIND_PRE_UPGRADE
	default:
		return backupifacev1.BackupKind_BACKUP_KIND_MANUAL
	}
}

func (s *Backups) ensureDir() error {
	return os.MkdirAll(s.directory, 0o755)
}

func (s *Backups) readSchemaVersion(ctx context.Context) int32 {
	var v int64
	// goose writes (version_id, is_applied) rows; the max applied id is the
	// current schema version. Don't fail backup if the table is missing.
	err := s.db.WithContext(ctx).Raw(
		`SELECT COALESCE(MAX(version_id), 0) FROM goose_db_version WHERE is_applied = true`,
	).Scan(&v).Error
	if err != nil {
		return 0
	}
	return int32(v)
}

func (s *Backups) readDBVersion(ctx context.Context) string {
	var v string
	q := `SELECT version()`
	if common.IsSQLite(s.db) {
		q = `SELECT sqlite_version()`
	}
	if err := s.db.WithContext(ctx).Raw(q).Scan(&v).Error; err != nil {
		return ""
	}
	return v
}

// callerName is the signed-in user's name for created_by ("" outside a request).
func (s *Backups) callerName(ctx context.Context) string {
	p, ok := auth.PrincipalFromContext(ctx)
	if !ok || p.UserID == "" {
		return ""
	}
	var u model.User
	if err := s.db.WithContext(ctx).Select("name").Where("id = ?", p.UserID).First(&u).Error; err != nil {
		return ""
	}
	return u.Name
}

// manifest is the on-disk shape of manifest.txt. Plain key=value lines so
// `cat manifest.txt` works without any tooling.
type manifest struct {
	CreatedAt     int64
	AppVersion    string
	DBVersion     string
	SchemaVersion int32
	SizeBytes     int64
	Kind          string // manual | auto | pre_restore | upload ("" = manual)
	CreatedBy     string // user name, "" for automatic
	Engine        string // sqlite | postgres
	// pre_upgrade only: the schema versions and release labels of the upgrade
	// this backup was taken before (0 / "" for every other kind).
	UpgradeFromSchema, UpgradeToSchema int64
	UpgradeFromApp, UpgradeToApp       string
}

func writeManifest(path string, m manifest) error {
	f, err := os.Create(path)
	if err != nil {
		return err
	}
	defer f.Close()
	w := bufio.NewWriter(f)
	fmt.Fprintf(w, "created_at=%d\n", m.CreatedAt)
	fmt.Fprintf(w, "created_at_iso=%s\n", time.Unix(m.CreatedAt, 0).Format(time.RFC3339))
	fmt.Fprintf(w, "app_version=%s\n", m.AppVersion)
	fmt.Fprintf(w, "db_version=%s\n", m.DBVersion)
	fmt.Fprintf(w, "schema_version=%d\n", m.SchemaVersion)
	fmt.Fprintf(w, "size_bytes=%d\n", m.SizeBytes)
	if m.Kind != "" {
		fmt.Fprintf(w, "kind=%s\n", m.Kind)
	}
	if m.CreatedBy != "" {
		// One line: a name never carries a newline, but never trust it.
		fmt.Fprintf(w, "created_by=%s\n", strings.ReplaceAll(m.CreatedBy, "\n", " "))
	}
	if m.Engine != "" {
		fmt.Fprintf(w, "engine=%s\n", m.Engine)
	}
	if m.Kind == kindPreUpgrade {
		fmt.Fprintf(w, "upgrade_from_schema=%d\n", m.UpgradeFromSchema)
		fmt.Fprintf(w, "upgrade_to_schema=%d\n", m.UpgradeToSchema)
		fmt.Fprintf(w, "upgrade_from_app=%s\n", strings.ReplaceAll(m.UpgradeFromApp, "\n", " "))
		fmt.Fprintf(w, "upgrade_to_app=%s\n", strings.ReplaceAll(m.UpgradeToApp, "\n", " "))
	}
	return w.Flush()
}

// readManifest best-effort parses manifest.txt. Missing file or lines leave
// zero values — the listing still shows the row.
func readManifest(path string) manifest {
	var m manifest
	f, err := os.Open(path)
	if err != nil {
		return m
	}
	defer f.Close()
	sc := bufio.NewScanner(f)
	for sc.Scan() {
		key, val, ok := strings.Cut(strings.TrimSpace(sc.Text()), "=")
		if !ok {
			continue
		}
		switch key {
		case "created_at":
			m.CreatedAt, _ = strconv.ParseInt(val, 10, 64)
		case "app_version":
			m.AppVersion = val
		case "db_version":
			m.DBVersion = val
		case "schema_version":
			n, _ := strconv.ParseInt(val, 10, 32)
			m.SchemaVersion = int32(n)
		case "size_bytes":
			m.SizeBytes, _ = strconv.ParseInt(val, 10, 64)
		case "kind":
			m.Kind = val
		case "created_by":
			m.CreatedBy = val
		case "engine":
			m.Engine = val
		case "upgrade_from_schema":
			m.UpgradeFromSchema, _ = strconv.ParseInt(val, 10, 64)
		case "upgrade_to_schema":
			m.UpgradeToSchema, _ = strconv.ParseInt(val, 10, 64)
		case "upgrade_from_app":
			m.UpgradeFromApp = val
		case "upgrade_to_app":
			m.UpgradeToApp = val
		}
	}
	return m
}

// readManifestSchemaVersion is the schema_version line alone (0 if absent).
func readManifestSchemaVersion(path string) int32 {
	return readManifest(path).SchemaVersion
}

// dumpFile returns the dump inside a backup directory and its engine:
// database.sqlite -> sqlite; database.sql.gz / database.sql -> postgres.
func dumpFile(dir string) (path, engine string, err error) {
	for _, c := range []struct{ name, engine string }{
		{sqliteDumpFileName, "sqlite"},
		{dumpFileName, "postgres"},
		{plainDumpFileName, "postgres"},
	} {
		p := filepath.Join(dir, c.name)
		if _, serr := os.Stat(p); serr == nil {
			return p, c.engine, nil
		}
	}
	return "", "", os.ErrNotExist
}

// engineName is "sqlite" or "postgres" for the running database.
func (s *Backups) engineName() string {
	if common.IsSQLite(s.db) {
		return "sqlite"
	}
	return "postgres"
}

// backupFromDir builds the listing row for one backup directory.
func backupFromDir(dir, name string) *backupifacev1.Backup {
	var size int64
	if p, _, err := dumpFile(dir); err == nil {
		if info, serr := os.Stat(p); serr == nil {
			size = info.Size()
		}
	}
	var created int64
	if t, perr := time.ParseInLocation("2006-01-02_150405",
		strings.TrimPrefix(name, "backup_"), time.Local); perr == nil {
		created = t.Unix()
	} else if di, derr := os.Stat(dir); derr == nil {
		created = di.ModTime().Unix()
	}
	m := readManifest(filepath.Join(dir, manifestFileName))
	out := &backupifacev1.Backup{
		Name:          name,
		CreatedAt:     created,
		SizeBytes:     size,
		SchemaVersion: m.SchemaVersion,
		Kind:          kindToProto(m.Kind),
		CreatedByName: m.CreatedBy,
	}
	if m.Kind == kindPreUpgrade {
		out.UpgradeFrom = UpgradeLabel(m.UpgradeFromApp, m.UpgradeFromSchema)
		out.UpgradeTo = UpgradeLabel(m.UpgradeToApp, m.UpgradeToSchema)
	}
	return out
}

// newBackupDir reserves a fresh backup_<ts> directory (bumping a second
// when the name is taken: two backups in one second must not collide).
func (s *Backups) newBackupDir(now time.Time) (name, dir string, at time.Time, err error) {
	if err := s.ensureDir(); err != nil {
		return "", "", now, err
	}
	for {
		name = "backup_" + now.Format("2006-01-02_150405")
		dir = filepath.Join(s.directory, name)
		if _, statErr := os.Stat(dir); os.IsNotExist(statErr) {
			break
		}
		now = now.Add(time.Second)
	}
	if err := os.MkdirAll(dir, 0o755); err != nil {
		return "", "", now, fmt.Errorf("mkdir backup: %w", err)
	}
	return name, dir, now, nil
}
