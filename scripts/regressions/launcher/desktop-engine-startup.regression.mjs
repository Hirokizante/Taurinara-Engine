import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { once } from "node:events";
import { cp, mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createInterface } from "node:readline";
import { finished } from "node:stream/promises";
import { test } from "node:test";
import { setTimeout as delay } from "node:timers/promises";

test(
  "the desktop launcher reports its own Engine ready and cleans up when its owner quits",
  { timeout: 15_000 },
  async () => {
    const runtime = await mkdtemp(join(tmpdir(), "taurinara-desktop-"));
    const entry = join(runtime, "packages", "server", "dist");
    const launcher = join(runtime, "launch-engine.mjs");
    try {
      await mkdir(entry, { recursive: true });
      // regression-layout: source-path run the real desktop launcher in its packaged layout.
      await cp(new URL("../../../desktop/launch-engine.mjs", import.meta.url), launcher);
      await writeFile(
        join(entry, "index.js"),
        `const http = require("node:http");
const { spawn } = require("node:child_process");
let helperInfo;
const server = http.createServer((req, res) => {
  if (helperInfo) res.setHeader("x-test-helper", helperInfo);
  res.end("owned Engine");
});
const ready = () => process.send({ type: "marinara:ready" });
server.listen(Number(process.env.PORT), process.env.HOST, () => {
  if (process.platform === "win32") return ready();
  const helper = spawn(process.execPath, ["-e", \`
    const server = require("node:http").createServer((req, res) => res.end("owned helper"));
    server.listen(0, "127.0.0.1", () => console.log(process.pid + ":" + server.address().port));
  \`], { stdio: ["ignore", "pipe", "ignore"] });
  helper.stdout.once("data", (chunk) => {
    helperInfo = chunk.toString().trim();
    ready();
  });
});
process.once("SIGTERM", () => {
  server.close(() => process.exit(42));
});`,
        "utf8",
      );

      const unrelated = createServer((req, res) => res.end("unrelated listener"));
      unrelated.listen(0, "127.0.0.1");
      await once(unrelated, "listening");
      const { port } = unrelated.address();
      const start = () =>
        spawn(process.execPath, [launcher], {
          cwd: tmpdir(),
          env: { ...process.env, HOST: "127.0.0.1", PORT: String(port) },
          stdio: ["pipe", "pipe", "pipe"],
        });

      try {
        const blocked = start();
        let output = "";
        blocked.stdout.setEncoding("utf8").on("data", (chunk) => (output += chunk));
        blocked.stderr.resume();
        const [code] = await once(blocked, "close");
        assert.equal(code, 1);
        assert.equal(output, "");
        assert.equal(await (await fetch(`http://127.0.0.1:${port}`)).text(), "unrelated listener");
      } finally {
        unrelated.close();
        await once(unrelated, "close");
      }

      const owned = start();
      const exited = once(owned, "close");
      owned.stderr.resume();
      const lines = createInterface({ input: owned.stdout });
      let helperPid;
      let helperUrl;
      try {
        try {
          const observed = await Promise.race([once(lines, "line"), exited.then(() => [])]);
          assert.deepEqual(observed, ["ready"]);
          const response = await fetch(`http://127.0.0.1:${port}`);
          assert.equal(await response.text(), "owned Engine");
          if (process.platform !== "win32") {
            const [pid, helperPort] = response.headers.get("x-test-helper").split(":");
            helperPid = Number(pid);
            helperUrl = `http://127.0.0.1:${helperPort}`;
            assert.equal(await (await fetch(helperUrl)).text(), "owned helper");
          }
        } finally {
          owned.stdin.end();
          lines.close();
          await finished(owned.stdout);
          await exited;
        }
        if (helperUrl) {
          assert.deepEqual(await exited, [42, null], "Engine can finish its SIGTERM handler");
          // The OS may release the helper's socket just after the launcher exits.
          for (let attempt = 0; attempt < 20; attempt++) {
            if (
              !(await fetch(helperUrl).then(
                (res) => res.text(),
                () => null,
              ))
            )
              break;
            await delay(25);
          }
          await assert.rejects(fetch(helperUrl), "The app-owned helper listener stops with the Engine");
          helperPid = undefined;
        } else {
          console.log("Skipping POSIX process-group cleanup on Windows.");
        }
        await assert.rejects(fetch(`http://127.0.0.1:${port}`));
      } finally {
        if (helperPid) {
          try {
            process.kill(helperPid, "SIGKILL");
          } catch (error) {
            if (error.code !== "ESRCH") throw error;
          }
        }
      }
    } finally {
      await rm(runtime, { recursive: true, force: true });
    }
  },
);
