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

test("the desktop launcher only reports readiness from its own bound Engine", { timeout: 15_000 }, async () => {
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
const server = http.createServer((req, res) => res.end("owned Engine"));
server.listen(Number(process.env.PORT), process.env.HOST, () => process.send({ type: "marinara:ready" }));`,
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
    try {
      const observed = await Promise.race([once(lines, "line"), exited.then(() => [])]);
      assert.deepEqual(observed, ["ready"]);
      assert.equal(await (await fetch(`http://127.0.0.1:${port}`)).text(), "owned Engine");
    } finally {
      owned.stdin.end();
      lines.close();
      await finished(owned.stdout);
      await exited;
    }
    await assert.rejects(fetch(`http://127.0.0.1:${port}`));
  } finally {
    await rm(runtime, { recursive: true, force: true });
  }
});
