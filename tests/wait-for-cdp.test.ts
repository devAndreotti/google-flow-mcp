import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import http from "node:http";
import type { AddressInfo } from "node:net";
import test from "node:test";
import { waitForCdp } from "../src/browser-manager.js";

function exitWith(code: number) {
  return spawn(process.execPath, ["-e", `process.exit(${code})`], { stdio: "ignore" });
}

async function lateCdpServer(delayMs: number) {
  const server = http.createServer((_request, response) => {
    response.writeHead(200, { "content-type": "application/json" });
    response.end("{}");
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const { port } = server.address() as AddressInfo;
  await new Promise<void>((resolve) => server.close(() => resolve()));
  // Re-listen on the same port later, like a relaunched browser that opens CDP after the launcher exits.
  const timer = setTimeout(() => server.listen(port, "127.0.0.1"), delayMs);
  return {
    endpoint: `http://127.0.0.1:${port}`,
    close: () => {
      clearTimeout(timer);
      server.closeAllConnections();
      server.close();
    },
  };
}

test("waitForCdp keeps polling after the launcher exits with code 0 (Chrome relaunch)", async () => {
  const cdp = await lateCdpServer(800);
  try {
    await waitForCdp(cdp.endpoint, exitWith(0), 5_000);
  } finally {
    cdp.close();
  }
});

test("waitForCdp fails fast when the launcher exits with a non-zero code", async () => {
  const cdp = await lateCdpServer(3_000);
  try {
    await assert.rejects(waitForCdp(cdp.endpoint, exitWith(3), 5_000), /exit code 3/);
  } finally {
    cdp.close();
  }
});

test("waitForCdp explains a profile hand-off when exit 0 never yields CDP", async () => {
  await assert.rejects(waitForCdp("http://127.0.0.1:9", exitWith(0), 1_500), /holding this account's profile/);
});
