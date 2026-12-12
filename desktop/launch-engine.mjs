// The native shell keeps stdin open for as long as it owns this Engine.
// Stdout is reserved for startup status from the Engine's private IPC channel.
import { fork } from "node:child_process";
import { mkdirSync, openSync, readFileSync, writeSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { resolveLauncherStorageDir } from "./scripts/protect-launcher-data.mjs";

const server = fileURLToPath(new URL("./packages/server/", import.meta.url));

// Importing the Engine can create .env and start recovery. Check the same
// directory it will open before even appending to the desktop log.
try {
  const { storageFormat } = JSON.parse(readFileSync(new URL("./storage-format.json", import.meta.url), "utf8"));
  if (!Number.isSafeInteger(storageFormat) || storageFormat < 1) throw new Error("Invalid bundle storage format");
  const storage = await resolveLauncherStorageDir();
  process.env.FILE_STORAGE_DIR = storage;
  let invalidManifest;
  for (const name of ["manifest.json", "manifest.json.bak"]) {
    let version;
    try {
      version = JSON.parse(readFileSync(join(storage, name), "utf8"))?.version;
      if (!Number.isSafeInteger(version) || version < 1) throw new SyntaxError("Invalid storage manifest");
    } catch (error) {
      if (error.code === "ENOENT") continue;
      if (!(error instanceof SyntaxError)) throw error;
      invalidManifest = error;
      continue;
    }
    if (version > storageFormat) {
      writeSync(1, `storage-too-new ${version} ${storageFormat}\n`);
      process.exit(1);
    }
    invalidManifest = undefined;
    break;
  }
  if (invalidManifest) throw invalidManifest;
} catch (error) {
  process.stderr.write(`${error.message}\n`);
  writeSync(1, "storage-unverified\n");
  process.exit(1);
}

mkdirSync(process.env.DATA_DIR, { recursive: true, mode: 0o700 });
const log = openSync(join(process.env.DATA_DIR, "engine.log"), "a", 0o600);
writeSync(log, `\nStarting Taurinara Engine on ${process.env.HOST}:${process.env.PORT}\n`);
const { builtAt } = JSON.parse(readFileSync(join(server, "dist/config/build-meta.json"), "utf8"));
const ownsProcessGroup = process.platform !== "win32";
const child = fork("dist/index.js", {
  cwd: server,
  env: { ...process.env, TAURINARA_BUILD: builtAt },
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
