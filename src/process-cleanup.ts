// Startup hygiene: MCP clients that reconnect or crash leave `node dist/index.js` processes behind, each one
// holding a login-bridge port (37421-37430). Only processes that are provably ours AND orphaned are stopped.
import { execFile } from "node:child_process";
import path from "node:path";
import { promisify } from "node:util";

const run = promisify(execFile);

export interface ProcessInfo {
  pid: number;
  parentPid: number;
  /** Milliseconds since epoch; 0 when unknown. */
  startedAt: number;
  commandLine: string;
}

function normalize(value: string): string {
  return value.replace(/\\/g, "/").replace(/"/g, "").toLowerCase();
}

/** True when the command line runs exactly this server's entry script under node. */
export function isOwnServerProcess(processInfo: ProcessInfo, scriptPath: string): boolean {
  const command = normalize(processInfo.commandLine);
  return /(?:^|[\s/])node(?:\.exe)?(?:\s|$)/.test(command) && command.includes(normalize(scriptPath));
}

/**
 * Orphans = other instances of this same script whose parent process is gone (or whose parent PID was
 * recycled by a process younger than the child). Instances with a living parent belong to an open MCP
 * client and are left alone.
 */
export function findOrphanedServers(processes: ProcessInfo[], selfPid: number, scriptPath: string): ProcessInfo[] {
  const byPid = new Map(processes.map((item) => [item.pid, item]));
  const ancestors = new Set<number>();
  for (let current = byPid.get(selfPid); current && !ancestors.has(current.pid); current = byPid.get(current.parentPid)) {
    ancestors.add(current.pid);
  }
  return processes.filter((item) => {
    if (item.pid === selfPid || ancestors.has(item.pid) || !isOwnServerProcess(item, scriptPath)) return false;
    const parent = byPid.get(item.parentPid);
    if (!parent || item.parentPid <= 1) return true;
    return Boolean(parent.startedAt && item.startedAt && parent.startedAt > item.startedAt + 1_000);
  });
}

/** Browser main processes started for one of this MCP's profile directories. */
export function findProfileBrowsers(processes: ProcessInfo[], profileDirectory: string): ProcessInfo[] {
  const flag = `--user-data-dir=${normalize(profileDirectory)}`;
  return processes.filter((item) => {
    const command = normalize(item.commandLine);
    const at = command.indexOf(flag);
    if (at < 0 || /--type=/.test(command)) return false;
    const next = command[at + flag.length];
    return next === undefined || next === " ";
  });
}

/**
 * Lists EVERY process: orphan detection needs the parents (shells, MCP clients), whatever they are called.
 * A partial list would make every server look orphaned.
 */
export async function listProcesses(): Promise<ProcessInfo[]> {
  try {
    if (process.platform === "win32") {
      const script = "Get-CimInstance Win32_Process | ForEach-Object { [pscustomobject]@{ p = $_.ProcessId; pp = $_.ParentProcessId; s = if ($_.CreationDate) { [DateTimeOffset]::new($_.CreationDate).ToUnixTimeMilliseconds() } else { 0 }; c = if ($_.Name -match '^(node|chrome|chromium|msedge)') { [string]$_.CommandLine } else { [string]$_.Name } } } | ConvertTo-Json -Compress";
      const { stdout } = await run("powershell.exe", ["-NoProfile", "-NonInteractive", "-Command", script], { timeout: 20_000, maxBuffer: 16 * 1024 * 1024, windowsHide: true });
      const parsed = JSON.parse(stdout.trim() || "[]") as unknown;
      const rows = (Array.isArray(parsed) ? parsed : [parsed]) as Array<{ p: number; pp: number; s: number; c: string | null }>;
      return rows.map((row) => ({ pid: row.p, parentPid: row.pp, startedAt: Number(row.s) || 0, commandLine: row.c ?? "" }));
    }
    const { stdout } = await run("ps", ["-eo", "pid=,ppid=,etimes=,args="], { timeout: 10_000, maxBuffer: 16 * 1024 * 1024 });
    const now = Date.now();
    return stdout.split("\n").flatMap((line) => {
      const match = line.trim().match(/^(\d+)\s+(\d+)\s+(\d+)\s+(.*)$/);
      if (!match) return [];
      return [{ pid: Number(match[1]), parentPid: Number(match[2]), startedAt: now - Number(match[3]) * 1_000, commandLine: match[4] ?? "" }];
    });
  } catch {
    return [];
  }
}

function stop(pid: number): boolean {
  try {
    process.kill(pid);
    return true;
  } catch {
    return false;
  }
}

export interface CleanupReport {
  otherInstances: number[];
  orphansStopped: number[];
}

/** Stops orphaned copies of this server. Disabled with FLOW_MCP_NO_CLEANUP=1. */
export async function cleanupOrphanedServers(scriptPath: string): Promise<CleanupReport> {
  const processes = await listProcesses();
  const absolute = path.resolve(scriptPath);
  const others = processes.filter((item) => item.pid !== process.pid && isOwnServerProcess(item, absolute));
  // Safety net: without our own process and its parent in the list, the snapshot is unusable for orphan detection.
  const self = processes.find((item) => item.pid === process.pid);
  const trustworthy = Boolean(self && processes.some((item) => item.pid === self.parentPid));
  const orphans = process.env.FLOW_MCP_NO_CLEANUP === "1" || !trustworthy ? [] : findOrphanedServers(processes, process.pid, absolute);
  const stopped = orphans.filter((item) => stop(item.pid)).map((item) => item.pid);
  return { otherInstances: others.map((item) => item.pid).filter((pid) => !stopped.includes(pid)), orphansStopped: stopped };
}

/** Stops browsers still holding a profile that nothing can attach to anymore (zombie Chrome). */
export async function stopUnreachableProfileBrowsers(profileDirectory: string): Promise<number[]> {
  if (process.env.FLOW_MCP_NO_CLEANUP === "1") return [];
  const browsers = findProfileBrowsers(await listProcesses(), path.resolve(profileDirectory));
  const stopped = browsers.filter((item) => stop(item.pid)).map((item) => item.pid);
  if (stopped.length) await new Promise((resolve) => setTimeout(resolve, 1_500));
  return stopped;
}
