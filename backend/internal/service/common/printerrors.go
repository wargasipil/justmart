package common

import (
	"connectrpc.com/connect"

	connectorifacev1 "github.com/justmart/backend/gen/connector_iface/v1"
	"github.com/justmart/backend/internal/errs"
)

// Printing's typed errors (docs/errors.md, card E5): a receipt, a label sheet
// or a kitchen ticket that cannot reach a printer says why, in the shop's
// words. The detail is ConnectorServiceErr (the print connector owns the
// subject); the connector service builds its own with the same helper.

// PrintErr builds one printing refusal.
func PrintErr(code connect.Code, token string, e *connectorifacev1.ConnectorServiceErr) *connect.Error {
	return errs.New(code, token, e)
}

// ErrPrinterUnreachable: the printer (an address or a printer name) did not
// take the job.
func ErrPrinterUnreachable(printer string) *connect.Error {
	return PrintErr(connect.CodeUnavailable, "print.printer_unreachable", &connectorifacev1.ConnectorServiceErr{
		Error: &connectorifacev1.ConnectorServiceErr_PrinterUnreachable{PrinterUnreachable: &connectorifacev1.PrinterUnreachableErr{Printer: printer}},
	})
}
