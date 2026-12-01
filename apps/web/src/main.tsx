import { mountWorkbench } from "./mount";
import { createDisconnectedClient } from "./client/disconnected";

const container = document.getElementById("root");
if (!container) throw new Error("Missing #root element");

/**
 * Entry selection lives here and only here. The Electron build and the Host
 * served build supply a client through mountWorkbench. The standalone default
 * reports an unavailable Host.
 */
if (document.querySelector('meta[name="whyj-workbench-host"]')?.getAttribute("content") === "1") {
  const { createHostClient } = await import("./client/host");
  mountWorkbench(container, createHostClient());
} else {
  mountWorkbench(container, createDisconnectedClient());
}
