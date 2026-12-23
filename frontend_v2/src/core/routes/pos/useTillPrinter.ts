import { useCallback, useState } from "react";

import { savedPrinter, savedPrinterDevice, savePrinter } from "../../lib/printer";
import { useConnectors } from "./queries";

// useTillPrinter: this PC's receipt printer (core Kasir and the restaurant
// Kasir). The pick lives in this browser's localStorage and only the user's
// own pick changes it: no effect clears it when the connector list is empty,
// still loading, or missing its computer (that erased it on page load in the
// old cashier and sent every till to the shop default printer).
export function useTillPrinter() {
  const connectors = useConnectors().data ?? [];
  const [printer, setPrinter] = useState(savedPrinter);
  const [deviceName, setDeviceName] = useState(savedPrinterDevice);
  const pick = useCallback((v: string, name: string) => {
    setPrinter(v);
    setDeviceName(v ? name : "");
    savePrinter(v, name);
  }, []);
  return { connectors, printer, deviceName, pick };
}
