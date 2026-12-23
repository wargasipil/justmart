package browser

import (
	"context"
	"net/http"
	"os"
	"path/filepath"
	"slices"
	"testing"
	"time"

	"connectrpc.com/connect"
	"github.com/wargasipil/san_e2e"

	connectorv1 "github.com/justmart/backend/gen/connector_iface/v1"
	"github.com/justmart/backend/gen/connector_iface/v1/connectorifacev1connect"
	settingsv1 "github.com/justmart/backend/gen/settings_iface/v1"
)

// Every PC keeps its own receipt printer (client report 2026-12-23: tills on
// different PCs printed to the same device). Two fake print connectors stand
// in for two till PCs; the browser pages are the two PCs' browsers.

// fakeConnector is a print connector the test runs: it dials the shop's
// ConnectorService.Connect stream and records the print jobs it receives.
type fakeConnector struct {
	t        *testing.T
	s        *Shop
	id, name string
	printers []string
	jobs     chan *connectorv1.PrintJob
	cancel   context.CancelFunc
	done     chan struct{}
}

func startConnector(t *testing.T, s *Shop, id, name string, printers ...string) *fakeConnector {
	t.Helper()
	c := &fakeConnector{t: t, s: s, id: id, name: name, printers: printers, jobs: make(chan *connectorv1.PrintJob, 16)}
	c.start()
	t.Cleanup(c.stop)
	return c
}

func (c *fakeConnector) start() {
	c.t.Helper()
	ctx, cancel := context.WithCancel(context.Background())
	client := connectorifacev1connect.NewConnectorServiceClient(http.DefaultClient, c.s.URL+"/api")
	stream, err := client.Connect(ctx, connect.NewRequest(&connectorv1.ConnectRequest{DeviceId: c.id, DeviceName: c.name, PrinterNames: c.printers}))
	if err != nil {
		cancel()
		c.t.Fatalf("connector %s: %v", c.name, err)
	}
	if !stream.Receive() || stream.Msg().GetRegistered() == nil {
		cancel()
		c.t.Fatalf("connector %s: not registered: %v", c.name, stream.Err())
	}
	c.cancel, c.done = cancel, make(chan struct{})
	go func() {
		defer close(c.done)
		defer stream.Close()
		for stream.Receive() {
			if j := stream.Msg().GetPrintJob(); j != nil {
				c.jobs <- j
			}
		}
	}()
	c.waitListed(true)
}

// stop takes the connector offline (its PC switched off) and waits until the
// shop no longer lists it.
func (c *fakeConnector) stop() {
	if c.cancel == nil {
		return
	}
	c.cancel()
	<-c.done
	c.cancel = nil
	c.waitListed(false)
}

func (c *fakeConnector) waitListed(want bool) {
	c.t.Helper()
	cl := connectorifacev1connect.NewConnectorServiceClient(http.DefaultClient, c.s.URL+"/api", connect.WithInterceptors(bearer(c.s.Owner.Access)))
	for end := time.Now().Add(10 * time.Second); ; {
		r, err := cl.ListConnectors(context.Background(), connect.NewRequest(&connectorv1.ListConnectorsRequest{}))
		if err == nil {
			listed := slices.ContainsFunc(r.Msg.GetConnectors(), func(x *connectorv1.Connector) bool { return x.GetDeviceId() == c.id })
			if listed == want {
				return
			}
		}
		if time.Now().After(end) {
			c.t.Fatalf("connector %s listed=%v, want %v (err %v)", c.name, !want, want, err)
		}
		time.Sleep(100 * time.Millisecond)
	}
}

// job waits for the next print job (or fails); none reports no job arrived.
func (c *fakeConnector) job() *connectorv1.PrintJob {
	c.t.Helper()
	select {
	case j := <-c.jobs:
		return j
	case <-time.After(10 * time.Second):
		c.t.Fatalf("connector %s got no print job", c.name)
		return nil
	}
}

func (c *fakeConnector) none() {
	c.t.Helper()
	select {
	case j := <-c.jobs:
		c.t.Fatalf("connector %s got a job for printer %q it should not have", c.name, j.GetPrinterName())
	case <-time.After(700 * time.Millisecond):
	}
}

func prnShot(p *san_e2e.Page, name string) {
	p.Evaluate(`new Promise(r => setTimeout(r, 900))`, nil)
	dir := filepath.Join("e2e-artifacts", "shots")
	_ = os.MkdirAll(dir, 0o755)
	p.Screenshot(filepath.Join(dir, name+".png"))
}

// prnPick picks printer on the till's printer menu (frontend_v2 Kasir).
func prnPick(p *san_e2e.Page, printer string) {
	p.TestID("pos-printer").Click()
	p.Role("menuitemradio", "/"+printer+"/").Click()
	san_e2e.Expect(p.TestID("pos-printer")).ToContainText(printer)
}

// prnPrintOrder prints the sale's receipt from its order page.
func prnPrintOrder(p *san_e2e.Page, saleID string) {
	p.Goto("/orders/" + saleID)
	p.Role("button", "Cetak struk").First().Click()
}

// Two PCs on one shop, each with its own connector + printer: each PC picks its
// own printer, keeps it across reloads and while its own connector is offline
// (shown "tidak tersambung"; printing then fails naming that computer and goes
// to NO other printer), and prints to its own printer again once back. A
// till's pick never changes the shop default (Pengaturan > Pencetakan), which
// shows this PC's own pick beside it.
//
// acceptance: PRINTER-5
func TestV2Printer_EveryPCKeepsItsOwnPrinter(t *testing.T) {
	t.Parallel()
	s := NewShop(t, V2(), ConnectorMode())
	ctx := context.Background()
	m := marker()
	teh := s.Product(t, "TH"+m, "Teh Botol "+m, "botol", 5000)
	s.Stock(t, teh, "LT"+m, 30, 3000)
	sale := sellCashSale(t, s, 1, teh)

	kasir1 := startConnector(t, s, "dev-kasir-1-"+m, "KASIR-1", "EPSON-1")
	kasir2 := startConnector(t, s, "dev-kasir-2-"+m, "KASIR-2", "EPSON-2")
	// The shop default (Pengaturan > Pencetakan): KASIR-1's printer.
	rpc(s.As.Settings.SetPrintTarget(ctx, connect.NewRequest(&settingsv1.SetPrintTargetRequest{
		ConnectorDeviceId: kasir1.id, PrinterName: "EPSON-1",
	}))).Must(t, "SetPrintTarget")

	allow := AllowConsole("503 (Service Unavailable)")
	pc1 := s.OwnerPage(t, allow)
	pc2 := s.OwnerPage(t, allow)
	pc1.Goto("/pos")
	pc2.Goto("/pos")
	prnPick(pc1, "EPSON-1")
	prnPick(pc2, "EPSON-2")

	// Reload both: each PC still shows its own printer.
	pc1.Reload()
	pc2.Reload()
	san_e2e.Expect(pc1.TestID("pos-printer")).ToContainText("EPSON-1")
	san_e2e.Expect(pc2.TestID("pos-printer")).ToContainText("EPSON-2")
	san_e2e.Expect(pc2.TestID("pos-printer-offline")).ToHaveCount(0)

	// Each prints to its own printer.
	prnPrintOrder(pc2, sale.GetId())
	if j := kasir2.job(); j.GetPrinterName() != "EPSON-2" {
		t.Fatalf("PC 2 printed to %q", j.GetPrinterName())
	}
	kasir1.none()
	prnPrintOrder(pc1, sale.GetId())
	if j := kasir1.job(); j.GetPrinterName() != "EPSON-1" {
		t.Fatalf("PC 1 printed to %q", j.GetPrinterName())
	}
	kasir2.none()

	// KASIR-2 goes offline: PC 2 keeps its pick, marked "tidak tersambung".
	kasir2.stop()
	pc2.Goto("/pos")
	san_e2e.Expect(pc2.TestID("pos-printer")).ToContainText("EPSON-2")
	san_e2e.Expect(pc2.TestID("pos-printer-offline")).ToContainText("tidak tersambung")
	pc2.TestID("pos-printer").Click()
	san_e2e.Expect(pc2.TestID("pos-printer-offline-hint")).ToBeVisible()
	san_e2e.Expect(pc2.Role("menuitemradio", "/EPSON-2/")).ToContainText("KASIR-2")
	prnShot(pc2, "printer-offline-pick-1280")
	pc2.Press("Escape")
	pc1.Goto("/pos")
	san_e2e.Expect(pc1.TestID("pos-printer")).ToContainText("EPSON-1")
	san_e2e.Expect(pc1.TestID("pos-printer-offline")).ToHaveCount(0)

	// Printing on PC 2 fails, naming its computer, and nothing reaches KASIR-1.
	prnPrintOrder(pc2, sale.GetId())
	san_e2e.Expect(pc2.Text("/Komputer KASIR-2 \\(printer kasir ini\\) tidak tersambung/").First()).ToBeVisible()
	prnShot(pc2, "printer-offline-print-error-1280")
	kasir1.none()
	var saved string
	pc2.Evaluate(`localStorage.getItem("justmart_pos_printer")`, &saved)
	if saved != kasir2.id+"|EPSON-2" {
		t.Fatalf("PC 2's pick after the failed print = %q", saved)
	}

	// Back online: PC 2 prints to its own printer again.
	kasir2.start()
	pc2.Goto("/pos")
	san_e2e.Expect(pc2.TestID("pos-printer-offline")).ToHaveCount(0)
	prnPrintOrder(pc2, sale.GetId())
	if j := kasir2.job(); j.GetPrinterName() != "EPSON-2" {
		t.Fatalf("PC 2 printed to %q after reconnecting", j.GetPrinterName())
	}
	kasir1.none()

	// The tills' picks did not touch the shop default; Pencetakan names it and
	// shows this PC's own pick.
	def := rpc(s.As.Settings.GetPrintTarget(ctx, connect.NewRequest(&settingsv1.GetPrintTargetRequest{}))).Must(t, "GetPrintTarget")
	if def.GetConnectorDeviceId() != kasir1.id || def.GetPrinterName() != "EPSON-1" {
		t.Fatalf("shop default changed to %q|%q", def.GetConnectorDeviceId(), def.GetPrinterName())
	}
	pc2.Goto("/settings?section=printing")
	san_e2e.Expect(pc2.Text("Printer default toko").First()).ToBeVisible()
	san_e2e.Expect(pc2.TestID("set-this-pc-printer")).ToContainText("EPSON-2")
	san_e2e.Expect(pc2.TestID("set-this-pc-printer")).ToContainText("KASIR-2")
	prnShot(pc2, "printer-settings-1280")
	pc1.Goto("/settings?section=printing")
	san_e2e.Expect(pc1.TestID("set-this-pc-printer")).ToContainText("EPSON-1")
}

// The phone Kasir has the printer menu too, and an offline pick shows there.
//
// acceptance: PRINTER-5
func TestV2Printer_PhoneShowsOfflinePick(t *testing.T) {
	t.Parallel()
	s := NewShop(t, V2(), ConnectorMode())
	m := marker()
	kasir1 := startConnector(t, s, "dev-kasir-1-"+m, "KASIR-1", "EPSON-1")
	_ = kasir1
	p := s.OwnerPage(t, Phone(), Storage(map[string]string{
		"justmart_pos_printer":        "dev-kasir-2-" + m + "|EPSON-2",
		"justmart_pos_printer_device": "KASIR-2",
	}))
	p.Goto("/pos")
	san_e2e.Expect(p.TestID("pos-printer-offline")).ToBeVisible()
	p.TestID("pos-printer").Click()
	san_e2e.Expect(p.Role("menuitemradio", "/EPSON-2/")).ToContainText("tidak tersambung")
	san_e2e.Expect(p.Role("menuitemradio", "/EPSON-1/")).ToBeVisible()
	NoSideScroll(t, p)
	prnShot(p, "printer-offline-pick-390")
	p.Press("Escape")
	var saved string
	p.Reload()
	p.Evaluate(`localStorage.getItem("justmart_pos_printer")`, &saved)
	if saved != "dev-kasir-2-"+m+"|EPSON-2" {
		t.Fatalf("pick after reload = %q", saved)
	}
}

// The old cashier at /lama: its pick used to be erased on page load (the
// connector list was still loading). It survives a reload and its connector
// being offline, shown "tidak tersambung".
//
// acceptance: PRINTER-6
func TestLamaPrinter_PickSurvivesReloadAndOffline(t *testing.T) {
	t.Parallel()
	on := true
	s := NewShop(t, Shipped(&on), ConnectorMode())
	m := marker()
	kasir1 := startConnector(t, s, "dev-kasir-1-"+m, "KASIR-1", "EPSON-1")
	kasir2 := startConnector(t, s, "dev-kasir-2-"+m, "KASIR-2", "EPSON-2")
	_ = kasir1
	p := s.OwnerPage(t)
	p.Goto("/lama/pos")
	if !isLama(p) {
		t.Fatal("/lama/pos is not the old cashier")
	}
	p.TestID("pos-printer").Click()
	p.Text("KASIR-2 · EPSON-2").Click()
	san_e2e.Expect(p.TestID("pos-printer")).ToContainText("EPSON-2")

	p.Reload()
	san_e2e.Expect(p.TestID("pos-printer")).ToContainText("EPSON-2")

	kasir2.stop()
	p.Reload()
	san_e2e.Expect(p.TestID("pos-printer")).ToContainText("EPSON-2")
	san_e2e.Expect(p.TestID("pos-printer")).ToContainText("tidak tersambung")
	prnShot(p, "printer-lama-offline-pick-1280")
	p.TestID("pos-printer").Click()
	san_e2e.Expect(p.Text("KASIR-2 · EPSON-2")).ToBeVisible()
	san_e2e.Expect(p.Text("/^Printer kasir ini belum tersambung/")).ToBeVisible()
	prnShot(p, "printer-lama-offline-menu-1280")
	p.Press("Escape")
	// Still stored after the connector list loaded without it.
	p.Evaluate(`new Promise(r => setTimeout(r, 6000))`, nil) // one more connector poll (5 s)
	var saved string
	p.Evaluate(`localStorage.getItem("justmart_pos_printer")`, &saved)
	if saved != kasir2.id+"|EPSON-2" {
		t.Fatalf("old cashier's pick = %q", saved)
	}
}
