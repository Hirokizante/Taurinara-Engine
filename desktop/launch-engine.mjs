// The native shell keeps stdin open for as long as it owns this Engine.
// Stdout is reserved for startup status from the Engine's private IPC channel.
import { fork } from "node:child_process";
import { fileURLToPath } from "node:url";

const server = fileURLToPath(new URL("./packages/server/", import.meta.url));
const ownsProcessGroup = process.platform !== "win32";
const child = fork("dist/index.js", {
  cwd: server,
  detached: ownsProcessGroup,
  stdio: ["ignore", 2, 2, "ipc"],
});

let ready = false;
let portInUse = false;
let stopping = false;
let stopDeadline;
const startupDeadline = setTimeout(() => {
  process.stderr.write("Timed out waiting for the Engine to start.\n");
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
child.once("error", (error) => process.stderr.write(`${error.message}\n`));
child.once("close", (code) => {
  clearTimeout(startupDeadline);
  clearTimeout(stopDeadline);
  // Give the Engine its normal shutdown first, then reap helpers that outlived it.
  if (ownsProcessGroup && child.pid !== undefined) {
    try {
      process.kill(-child.pid, "SIGKILL");
    } catch (error) {
      if (error.code !== "ESRCH") process.stderr.write(`${error.message}\n`);
    }
  }
  process.stdin.destroy();
  // Report the conflict after the failed attempt has finished releasing its resources.
  if (!ready && !stopping && portInUse) process.stdout.write("port-in-use\n");
  process.exitCode = ready ? (code ?? (stopping ? 0 : 1)) : 1;
});
