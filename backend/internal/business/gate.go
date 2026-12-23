package business

import (
	"context"
	errorifacev1 "github.com/justmart/backend/gen/error_iface/v1"
	"github.com/justmart/backend/internal/errs"
	"strings"

	"connectrpc.com/connect"
)

// Packs that may call an API that belongs to a pack. ONE table for the whole
// server: a service (or a single method, which wins over its service) listed
// here is open only to the packs named; anything not listed is core and open to
// every pack, so adding a core service never needs an edit here. A pack's own
// services go in when the pack ships (restaurant: TableService, KitchenService,
// ModifierService...).
var (
	packServices = map[string][]Type{
		// Resep: prescriptions exist only in a pharmacy.
		"prescription_iface.v1.PrescriptionService": {Pharmacy},
		// Menu options ("Pilihan", card R6): restaurant only. AddItem's
		// option_ids are refused elsewhere (sale.options_not_available).
		"inventory_iface.v1.ModifierService": {Restaurant},
		// Meja (card R7): areas, tables, open bills on them.
		"pos_iface.v1.TableService": {Restaurant},
		// Dapur (card R8): stations, kitchen tickets, the kitchen screen, the
		// void log.
		"pos_iface.v1.KitchenService": {Restaurant},
		// Saluran penjualan (card R9): ojol channels typed in by hand.
		"pos_iface.v1.ChannelService": {Restaurant},
		// The restaurant dashboard and Analitik tabs (card R10).
		"pos_iface.v1.RestoReportService": {Restaurant},
	}
	packMethods = map[string][]Type{
		// Attaching a prescription to a sale (Kasir, F5): pharmacy only.
		"/pos_iface.v1.SaleService/AttachPrescription": {Pharmacy},
		"/pos_iface.v1.SaleService/DetachPrescription": {Pharmacy},
		// Open orders ("Bayar nanti": Kirim ke dapur, Belum bayar) and the
		// "Servis & pembayaran" settings: restaurant only (card R3). The
		// split payment itself rides on CompleteSale, which refuses tenders
		// outside a restaurant (sale.split_not_available).
		"/pos_iface.v1.SaleService/SendSale":                     {Restaurant},
		"/pos_iface.v1.SaleService/ListOpenOrders":               {Restaurant},
		"/settings_iface.v1.SettingsService/GetCheckoutSettings": {Restaurant},
		"/settings_iface.v1.SettingsService/SetCheckoutSettings": {Restaurant},
		// Changing a line's options and kitchen note (card R6).
		"/pos_iface.v1.SaleService/SetItemOptions": {Restaurant},
		// The Kasir resto's order header: type + name + queue number (card R5).
		"/pos_iface.v1.SaleService/SetOrderInfo": {Restaurant},
		// Paying a bill split equally (Bagi rata, card R7).
		"/pos_iface.v1.SaleService/PayBillPart": {Restaurant},
	}
)

// Allowed reports whether a shop of type t may call the Connect procedure
// ("/pkg.Service/Method").
func Allowed(t Type, procedure string) bool {
	packs, ok := packMethods[procedure]
	if !ok {
		svc := strings.TrimPrefix(procedure, "/")
		if i := strings.IndexByte(svc, '/'); i >= 0 {
			svc = svc[:i]
		}
		packs, ok = packServices[svc]
	}
	if !ok {
		return true // core
	}
	for _, p := range packs {
		if p == t {
			return true
		}
	}
	return false
}

// GateToken is the error a refused call carries (Unimplemented: the API is not
// part of this shop's pack). The frontend translates it; the app never shows
// another pack's screens, so it reaches a person only through an old link or a
// hand-made request.
const GateToken = "business.not_in_pack"

// NewGate returns the unary interceptor that refuses another pack's APIs. It
// reads the type the boot bound to the DB, the same answer every handler gets.
func NewGate(t Type) connect.UnaryInterceptorFunc {
	return func(next connect.UnaryFunc) connect.UnaryFunc {
		return func(ctx context.Context, req connect.AnyRequest) (connect.AnyResponse, error) {
			if !Allowed(t, req.Spec().Procedure) {
				return nil, errs.Common(connect.CodeUnimplemented, GateToken, &errorifacev1.CommonErr{
					Error: &errorifacev1.CommonErr_NotInPack{NotInPack: &errorifacev1.NotInPackErr{BusinessType: string(t)}},
				})
			}
			return next(ctx, req)
		}
	}
}

// RoleAliases maps a stored role the pack does not have to the role it acts
// as: a user still marked APOTEKER in a shop that is not a pharmacy (left over
// from before a type change) is treated as a Kasir until the owner changes
// them. nil when nothing is aliased.
//
// A leftover restaurant role (WAITER, KITCHEN) in a pharmacy or a shop is NOT
// aliased: a Pelayan never takes money and Dapur only sees the kitchen, so
// turning either into a Kasir would hand them the till. They keep their role,
// which that pack's APIs and pages do not list, so they can sign in and see
// their profile until the owner gives them a role of this pack.
func RoleAliases(t Type) map[string]string {
	if t == Pharmacy {
		return nil
	}
	return map[string]string{"APOTEKER": "CASHIER"}
}
