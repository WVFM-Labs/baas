import { spawn, spawnSync } from "node:child_process";
import { closeSync, openSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = dirname(fileURLToPath(import.meta.url));
const PORT = Number(process.env.SMOKE_PORT || 3101);
const BASE_URL = `http://127.0.0.1:${PORT}`;
const npm = process.platform === "win32" ? "npm.cmd" : "npm";
const logPath = join(tmpdir(), `legal-agent-prod-smoke-${process.pid}.log`);
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

function fail(message) {
  throw new Error(message);
}

function logTail(lines = 20) {
  try {
    return readFileSync(logPath, "utf8").trim().split("\n").slice(-lines).join("\n");
  } catch {
    return "";
  }
}

async function packIsUp() {
  try {
    const mcp = new URL(process.env.LEGAL_PACK_MCP_URL || "http://localhost:3000/api/mcp");
    const health = new URL("/api/health", mcp);
    const response = await fetch(health, { signal: AbortSignal.timeout(5000) });
    return response.ok;
  } catch {
    return false;
  }
}

function build() {
  const result = spawnSync(npm, ["run", "build"], {
    cwd: ROOT,
    env: process.env,
    stdio: "inherit",
    timeout: 300_000,
    shell: process.platform === "win32",
  });
  if (result.error) fail(`build failed: ${result.error.message}`);
  if (result.status !== 0) fail(`build exited with ${result.status}`);
}

function start() {
  const fd = openSync(logPath, "w");
  const server = spawn(npm, ["start"], {
    cwd: ROOT,
    env: { ...process.env, PORT: String(PORT) },
    detached: process.platform !== "win32",
    stdio: ["ignore", fd, fd],
    shell: process.platform === "win32",
  });
  closeSync(fd);
  return server;
}

async function waitForRoute(server) {
  const deadline = Date.now() + 60_000;
  while (Date.now() < deadline) {
    if (server.exitCode !== null) fail(`server exited with ${server.exitCode}\n${logTail()}`);
    try {
      const response = await fetch(`${BASE_URL}/eve/v1/legal/ask`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: "{}",
        signal: AbortSignal.timeout(2000),
      });
      if (response.status === 400) return;
    } catch {
      // Not ready yet.
    }
    await sleep(500);
  }
  fail(`server did not become ready\n${logTail()}`);
}

async function stop(server) {
  if (!server || server.exitCode !== null) return;
  if (process.platform === "win32") {
    spawnSync("taskkill", ["/pid", String(server.pid), "/T", "/F"], { stdio: "ignore" });
  } else {
    try {
      process.kill(-server.pid, "SIGTERM");
    } catch {
      try {
        server.kill("SIGTERM");
      } catch {}
    }
  }
  await Promise.race([new Promise((resolve) => server.once("exit", resolve)), sleep(3000)]);
  if (server.exitCode === null && process.platform !== "win32") {
    try {
      process.kill(-server.pid, "SIGKILL");
    } catch {}
  }
}

let server;
try {
  if (!Number.isInteger(PORT) || PORT < 1) fail("SMOKE_PORT must be a port number.");
  if (!process.env.AI_GATEWAY_API_KEY) fail("Set AI_GATEWAY_API_KEY before running the smoke test.");
  if (!(await packIsUp())) fail("The pack is not running. Start it first: cd .. && npm run dev");

  build();
  server = start();
  await waitForRoute(server);

  const check = spawnSync(process.execPath, [join(ROOT, "check-links.mjs")], {
    cwd: ROOT,
    env: { ...process.env, EVE_URL: BASE_URL, CHECK_LINKS_ALLOW_CORRECTED: "1" },
    stdio: "inherit",
    timeout: 180_000,
  });
  if (check.error) fail(`check-links failed: ${check.error.message}`);
  if (check.status !== 0) fail("the guarded route check failed");

  console.log(`production smoke passed on port ${PORT}`);
} catch (error) {
  console.error(`production smoke failed: ${error.message}`);
  const tail = logTail();
  if (tail) console.error(`--- server log ---\n${tail}`);
  process.exitCode = 1;
} finally {
  await stop(server);
}
