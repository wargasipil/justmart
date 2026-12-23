// Receipt-printer selection for the POS header (connector mode). Split out of
// routes/Pos.tsx.
//
// Live list of connectors + their printers (polls 5s); the cashier picks the
// print device from the header. The choice persists per device (this
// browser's localStorage) and drives the receipt Print. "" = Auto (the server
// resolves the saved default / sole connector).
//
// Every PC keeps ITS OWN pick until the cashier picks another. This hook used
// to drop the pick in an effect whenever the connector list lacked it: on
// page load the list is still empty, so every till lost its printer and
// printed to the shop default (client report 2026-12-23). Nothing clears it
// now; an offline pick stays in the picker, marked "not connected", and a
// print to it fails naming that computer instead of using another PC's printer.
import { useCallback, useMemo, useState } from "react";

import {
  POS_PRINTER_DEVICE_KEY,
  POS_PRINTER_KEY,
  decodePrinter,
  printerChoices,
  savePosPrinter,
} from "../../lib/printerTarget";
import { useConnectorsQuery } from "../../queries/connectors";

export function usePosPrinter() {
  const connectorsQ = useConnectorsQuery();
  const connectors = useMemo(() => connectorsQ.data ?? [], [connectorsQ.data]);
  const [printerValue, setPrinterValue] = useState<string>(
    () => localStorage.getItem(POS_PRINTER_KEY) ?? "",
  );
  const [deviceName, setDeviceName] = useState<string>(
    () => localStorage.getItem(POS_PRINTER_DEVICE_KEY) ?? "",
  );
  const choices = useMemo(
    () => printerChoices(connectors, printerValue, deviceName),
    [connectors, printerValue, deviceName],
  );
  // Show the picker when a printer is connected OR this PC has a pick.
  const hasPrinters = choices.length > 0;

  const onPickPrinter = useCallback(
    (v: string) => {
      const name = v ? (choices.find((c) => c.value === v)?.deviceName ?? "") : "";
      setPrinterValue(v);
      setDeviceName(name);
      savePosPrinter(v, name);
    },
    [choices],
  );

  return {
    connectors,
    choices,
    hasPrinters,
    printerValue,
    onPickPrinter,
    /** The decoded target to hand to <ReceiptDialog>. */
    printerTarget: decodePrinter(printerValue),
  };
}
