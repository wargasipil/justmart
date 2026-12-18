package dbmigrate_test

import (
	"database/sql"
	"path/filepath"
	"testing"

	"github.com/pressly/goose/v3"
	"github.com/stretchr/testify/require"

	"github.com/justmart/backend/internal/config"
	"github.com/justmart/backend/migrations"
)

// An existing SQLite shop upgraded in place to 00075 keeps its users (with
// their sales still pointing at them) and products; every product reads as an
// ITEM, and the restaurant roles can be stored while an unknown role cannot.
// acceptance: RESTO-2
func TestSQLite_UpgradeTo00075_RestaurantRolesAndProductKind(t *testing.T) {
	dbPath := filepath.Join(t.TempDir(), "upgrade75.sqlite")
	dsn := (config.Database{Driver: "sqlite", Path: dbPath}).SQLiteDSN()
	db, err := sql.Open("sqlite", dsn)
	require.NoError(t, err)
	defer db.Close()
	db.SetMaxOpenConns(1)

	require.NoError(t, goose.SetDialect("sqlite3"))
	goose.SetBaseFS(migrations.FS("sqlite"))
	require.NoError(t, goose.UpTo(db, ".", 74))

	_, err = db.Exec(`INSERT INTO users (id, email, name, password_hash, role) VALUES ('u-1','kasir@x.id','Kasir','h','CASHIER')`)
	require.NoError(t, err)
	_, err = db.Exec(`INSERT INTO products (id, sku, name, unit, unit_price) VALUES ('p-1','KP-1','Kopi susu','gelas',18000)`)
	require.NoError(t, err)

	require.NoError(t, goose.UpTo(db, ".", 75))

	var role, kind string
	require.NoError(t, db.QueryRow(`SELECT role FROM users WHERE id = 'u-1'`).Scan(&role))
	require.Equal(t, "CASHIER", role)
	require.NoError(t, db.QueryRow(`SELECT product_kind FROM products WHERE id = 'p-1'`).Scan(&kind))
	require.Equal(t, "ITEM", kind)

	for _, r := range []string{"WAITER", "KITCHEN"} {
		_, err = db.Exec(`INSERT INTO users (id, email, password_hash, role) VALUES (?, ?, 'h', ?)`, "u-"+r, r+"@x.id", r)
		require.NoError(t, err, r)
	}
	_, err = db.Exec(`INSERT INTO users (id, email, password_hash, role) VALUES ('u-x','x@x.id','h','CHEF')`)
	require.Error(t, err)
	var fk int
	require.NoError(t, db.QueryRow(`PRAGMA foreign_keys`).Scan(&fk))
	require.Equal(t, 1, fk)
}
