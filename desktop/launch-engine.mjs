// The native shell keeps stdin open for as long as it owns this Engine.
// Stdout is reserved for readiness from the Engine's private IPC channel.
import { fork } from "node:child_process";
import { fileURLToPath } from "node:url";

const server = fileURLToPath(new URL("./packages/server/", import.meta.url));
const child = fork("dist/index.js", {
  cwd: server,
  stdio: ["ignore", 2, 2, "ipc"],
});

let ready = false;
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
  if (ready || stopping || message?.type !== "marinara:ready") return;
  ready = true;
  clearTimeout(startupDeadline);
  process.stdout.write("ready\n");
});
child.once("error", (error) => process.stderr.write(`${error.message}\n`));
child.once("close", (code) => {
  clearTimeout(startupDeadline);
  clearTimeout(stopDeadline);
  process.stdin.destroy();
  process.exitCode = ready ? (code ?? (stopping ? 0 : 1)) : 1;
});
