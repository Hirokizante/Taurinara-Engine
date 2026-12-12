// The native shell keeps stdin open for as long as it owns this Engine.
// Stdout is reserved for startup status from the Engine's private IPC channel.
import { fork } from "node:child_process";
import { mkdirSync, openSync, readFileSync, readdirSync, realpathSync, statSync, writeSync } from "node:fs";
import { dirname, extname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { resolveLauncherStorageDir } from "./scripts/protect-launcher-data.mjs";

const server = fileURLToPath(new URL("./packages/server/", import.meta.url));

function storedFormat(storage) {
  // A crash can leave only the backup or a truncated primary.
  let invalid = false;
  for (const name of ["manifest.json", "manifest.json.bak"]) {
    try {
      const version = JSON.parse(readFileSync(join(storage, name), "utf8"))?.version;
      if (Number.isSafeInteger(version) && version > 0) return version;
    } catch (error) {
      if (error.code === "ENOENT") continue;
      if (!(error instanceof SyntaxError)) throw error;
    }
    invalid = true;
  }
  if (invalid) throw new Error("Invalid storage manifest");
  try {
    if (readdirSync(join(storage, "tables")).length) throw new Error("Missing storage manifest");
  } catch (error) {
    if (error.code !== "ENOENT") throw error;
  }
  return null;
}

// Resolve the nearest existing ancestor, including symlinks to the app,
// even if this is the first launch and the storage folder is still missing.
function insideBundle(storage) {
  const bundle = fileURLToPath(new URL("../../../", import.meta.url));
  if (extname(bundle).toLowerCase() !== ".app") return false;
  const app = statSync(bundle, { bigint: true });
  let path = storage;
  for (;;) {
    try {
      path = realpathSync(path);
      break;
    } catch (error) {
      if (error.code !== "ENOENT" || dirname(path) === path) throw error;
      path = dirname(path);
    }
  }
  // realpath resolves links but can preserve the caller's casing on macOS.
  for (;;) {
    const ancestor = statSync(path, { bigint: true });
    if (ancestor.dev === app.dev && ancestor.ino === app.ino) return true;
    const parent = dirname(path);
    if (parent === path) return false;
    path = parent;
  }
}

function stopBeforeLaunch(status) {
  writeSync(1, status + "\n");
  process.exit(1);
}

// Importing the Engine can create .env and start recovery. Check the same
// directory it will open before even appending to the desktop log.
try {
  const { storageFormat } = JSON.parse(readFileSync(new URL("./storage-format.json", import.meta.url), "utf8"));
  if (!Number.isSafeInteger(storageFormat) || storageFormat < 1) throw new Error("Invalid bundle storage format");
  const storage = await resolveLauncherStorageDir();
  const version = storedFormat(storage);
  if (version > storageFormat) stopBeforeLaunch(`storage-too-new ${version} ${storageFormat}`);

  // Relative FILE_STORAGE_DIR values resolve from packages/server inside the replaceable app.
  if (insideBundle(storage)) stopBeforeLaunch("storage-in-bundle");
  process.env.FILE_STORAGE_DIR = storage;
} catch (error) {
  process.stderr.write(`${error.message}\n`);
  stopBeforeLaunch("storage-unverified");
}

let log;
try {
  mkdirSync(process.env.DATA_DIR, { recursive: true, mode: 0o700 });
  log = openSync(join(process.env.DATA_DIR, "engine.log"), "a", 0o600);
  writeSync(log, `\nStarting Taurinara Engine on ${process.env.HOST}:${process.env.PORT}\n`);
} catch (error) {
  process.stderr.write(`${error.message}\n`);
  stopBeforeLaunch("log-unavailable");
}
const ownsProcessGroup = process.platform !== "win32";
const child = fork("dist/index.js", {
  cwd: server,
  env: { ...process.env, TAURINARA_DESKTOP: "1" },
  detached: ownsProcessGroup,
  stdio: ["ignore", log, log, "ipc"],
});

let ready = false;
let portInUse = false;
let stopping = false;
let stopDeadline;
const startupDeadline = setTimeout(() => {
  writeSync(log, "Timed out waiting for the Engine to start.\n");
  stop();
}, 60_000);

function stop() {
  if (stopping) return;
  stopping = true;
  child.kill("SIGTERM");
  stopDeadline = setTimeout(() => child.kill("SIGKILL"), 10_000);
}

process.stdin.once("end", stop);
process.stdin.once("error", stop);
process.stdout.once("error", stop);
process.stdin.resume();
process.once("SIGTERM", stop);
process.once("SIGINT", stop);

child.on("message", (message) => {
  if (ready || stopping) return;
  if (message?.type === "marinara:port-in-use") portInUse = true;
  if (message?.type === "marinara:ready") {
    ready = true;
    clearTimeout(startupDeadline);
    process.stdout.write("ready\n");
  }
});
child.once("error", (error) => writeSync(log, `${error.message}\n`));
child.once("close", (code) => {
  clearTimeout(startupDeadline);
  clearTimeout(stopDeadline);
  // Give the Engine its normal shutdown first, then reap helpers that outlived it.
  if (ownsProcessGroup && child.pid !== undefined) {
    try {
      process.kill(-child.pid, "SIGKILL");
    } catch (error) {
      if (error.code !== "ESRCH") writeSync(log, `${error.message}\n`);
    }
  }
  process.stdin.destroy();
  // Report the conflict after the failed attempt has finished releasing its resources.
  if (!ready && !stopping && portInUse) process.stdout.write("port-in-use\n");
  process.exitCode = ready ? (code ?? (stopping ? 0 : 1)) : 1;
});
