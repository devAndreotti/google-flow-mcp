import assert from "node:assert/strict";
import test from "node:test";
import { findOrphanedServers, findProfileBrowsers, isOwnServerProcess, type ProcessInfo } from "../src/process-cleanup.js";

const script = "D:\\Tools\\google-flow-mcp\\dist\\index.js";
const proc = (pid: number, parentPid: number, commandLine: string, startedAt = 1_000_000): ProcessInfo => ({ pid, parentPid, commandLine, startedAt });

test("only node processes running this exact entry script are considered ours", () => {
  assert.equal(isOwnServerProcess(proc(1, 0, `"C:\\Program Files\\nodejs\\node.exe" ${script}`), script), true);
  assert.equal(isOwnServerProcess(proc(1, 0, "node  D:/Tools/google-flow-mcp/dist/index.js"), script), true);
  assert.equal(isOwnServerProcess(proc(1, 0, "node D:\\Tools\\other-mcp\\dist\\index.js"), script), false);
  assert.equal(isOwnServerProcess(proc(1, 0, `notepad.exe ${script}`), script), false);
  assert.equal(isOwnServerProcess(proc(1, 0, "node /srv/google-flow-mcp/dist/index.js"), "/srv/google-flow-mcp/dist/index.js"), true);
});

test("orphans are our servers whose parent is gone or was recycled; live sessions are kept", () => {
  const processes = [
    proc(10, 1, "claude.exe"),
    proc(100, 10, `node ${script}`, 2_000_000),          // self
    proc(200, 10, `node ${script}`, 1_500_000),          // sibling of a live client
    proc(300, 9999, `node ${script}`, 1_200_000),        // parent gone
    proc(400, 20, `node ${script}`, 1_000_000),          // parent pid recycled by a younger process
    proc(20, 1, "explorer.exe", 1_900_000),
    proc(500, 9998, "node D:\\Tools\\other-mcp\\dist\\index.js"), // not ours
    proc(600, 9997, `"C:\\Program Files\\nodejs\\node.exe" ${script}`, 900_000),
  ];
  assert.deepEqual(findOrphanedServers(processes, 100, script).map((item) => item.pid).sort((a, b) => a - b), [300, 400, 600]);
});

test("a wrapper that launched this server is never treated as an orphan of itself", () => {
  const processes = [
    proc(50, 9999, `node ${script}`),      // would look orphaned…
    proc(100, 50, `node ${script}`),       // …but it is our own ancestor
  ];
  assert.deepEqual(findOrphanedServers(processes, 100, script), []);
});

test("profile browsers match the exact profile directory and skip renderer children", () => {
  const profile = "C:\\Users\\someone\\AppData\\Local\\flow-mcp\\profiles\\personal";
  const processes = [
    proc(1, 0, `"C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe" --remote-debugging-port=5 --user-data-dir=${profile} --profile-directory=Default`),
    proc(2, 1, `chrome.exe --type=renderer --user-data-dir=${profile}`),
    proc(3, 0, `chrome.exe --user-data-dir=${profile}2 --app=x`),
    proc(4, 0, "chrome.exe --user-data-dir=C:\\Users\\someone\\AppData\\Local\\Google\\Chrome\\User Data"),
  ];
  assert.deepEqual(findProfileBrowsers(processes, profile).map((item) => item.pid), [1]);
});

test("servers whose parent is any living process (shell, MCP client) are not orphans", () => {
  const processes = [
    proc(10, 1, "cmd.exe", 500_000),
    proc(11, 1, "Code.exe", 500_000),
    proc(100, 10, `node ${script}`, 2_000_000), // self
    proc(200, 11, `node ${script}`, 900_000),
    proc(300, 10, `node ${script}`, 900_000),
  ];
  assert.deepEqual(findOrphanedServers(processes, 100, script), []);
});
