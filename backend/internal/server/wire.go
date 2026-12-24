//go:build wireinject

// The build tag makes sure this stub is not built into the real binary — it is
// the input Wire reads to generate wire_gen.go. Regenerate with `make wire`
// (or `go tool wire ./internal/server`) after changing providers.go.
package server

import (
	"github.com/google/wire"
)

// InitApp builds the whole server object graph: config -> DB (migrated) ->
// auth primitives -> every ConnectRPC service -> the HTTP stack. The returned
// cleanup closes the DB pool.
func InitApp(path ConfigPath, version BuildVersion, spa SPAHandler, legacy LegacySPAHandler, manual ManualFS) (*App, func(), error) {
	wire.Build(appSet)
	return nil, nil, nil
}
