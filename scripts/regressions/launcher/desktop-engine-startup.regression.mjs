import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { once } from "node:events";
import { existsSync } from "node:fs";
import { cp, mkdir, mkdtemp, readFile, readdir, rm, symlink, writeFile } from "node:fs/promises";
import { createServer } from "node:http";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createInterface } from "node:readline";
import { finished } from "node:stream/promises";
import { test } from "node:test";
import { setTimeout as delay } from "node:timers/promises";
import { pathToFileURL } from "node:url";

// regression-layout: source-path run the real desktop launcher in its packaged layout.
async function copyLauncher(runtime) {
  await cp(new URL("../../../desktop/launch-engine.mjs", import.meta.url), join(runtime, "launch-engine.mjs"));
  await cp(
    new URL("../../protect-launcher-data.mjs", import.meta.url),
    join(runtime, "scripts", "protect-launcher-data.mjs"),
  );
  await cp(new URL("../../../storage-format.json", import.meta.url), join(runtime, "storage-format.json"));
}

test("an older desktop build stops before opening the log or starting the Engine", async () => {
  const root = await mkdtemp(join(tmpdir(), "taurinara-downgrade-"));
  const runtime = join(root, "Taurinara Engine.app", "Contents", "Resources", "engine");
  const data = join(root, "data");
  const storage = join(data, "storage");
  try {
    await mkdir(join(runtime, "packages", "server", "dist"), { recursive: true });
    await copyLauncher(runtime);
    const { storageFormat } = JSON.parse(await readFile(join(runtime, "storage-format.json"), "utf8"));
    const newer = storageFormat + 1;
    await mkdir(storage, { recursive: true });
    await writeFile(join(storage, "manifest.json"), JSON.stringify({ version: newer }), "utf8");
    await writeFile(join(data, "engine.log"), "previous launch", "utf8");
    await writeFile(join(data, "image.png"), Buffer.from([1, 2, 3]));
    await writeFile(
      join(runtime, "packages", "server", "dist", "index.js"),
      'require("node:fs").writeFileSync(require("node:path").join(process.env.DATA_DIR, "started"), "yes"); process.send({ type: "marinara:ready" });',
      "utf8",
    );
    const snapshot = async () =>
      Promise.all(
        (await readdir(data, { recursive: true, withFileTypes: true }))
          .filter((entry) => entry.isFile())
          .map(async (entry) => [entry.name, await readFile(join(entry.parentPath, entry.name))]),
      );
    const launch = async () => {
      const result = spawn(process.execPath, [join(runtime, "launch-engine.mjs")], {
        env: { DATA_DIR: data, MARINARA_ENV_FILE: join(data, ".env") },
        timeout: 10_000,
      });
      let output = "";
      result.stdout.setEncoding("utf8").on("data", (chunk) => (output += chunk));
      const [code] = await once(result, "close");
      return { code, output };
    };
    const expectBlocked = async (message) => {
      const before = await snapshot();
      assert.deepEqual(await launch(), { code: 1, output: message });
      assert.deepEqual(await snapshot(), before);
    };
    const mismatch = `storage-too-new ${newer} ${storageFormat}\n`;
    await expectBlocked(mismatch);

    const custom = join(data, "custom storage");
    await mkdir(custom);
    await writeFile(join(data, ".env"), `FILE_STORAGE_DIR='${custom}'`, "utf8");
    await writeFile(join(storage, "manifest.json"), JSON.stringify({ version: storageFormat }), "utf8");
    await writeFile(join(custom, "manifest.json.bak"), JSON.stringify({ version: newer }), "utf8");
    await expectBlocked(mismatch);
    await writeFile(join(custom, "manifest.json"), "{", "utf8");
    await expectBlocked(mismatch);
    await rm(join(custom, "manifest.json.bak"));
    await expectBlocked("storage-unverified\n");

    await rm(join(custom, "manifest.json"));
    await mkdir(join(custom, "tables"));
    await writeFile(join(custom, "tables", "chats.json"), "[]", "utf8");
    await expectBlocked("storage-unverified\n");

    await writeFile(join(data, ".env"), "FILE_STORAGE_DIR=./data/storage", "utf8");
    await expectBlocked("storage-in-bundle\n");

    const pointAt = (path) => writeFile(join(data, ".env"), `FILE_STORAGE_DIR='${join(path, "new", "storage")}'`);
    const alias = join(root, "engine-link");
    await symlink(runtime, alias, "junction");
    await pointAt(alias);
    await expectBlocked("storage-in-bundle\n");

    // The same spelling can identify the bundle on one volume and a separate directory on another.
    const variant = join(root, "taurinara engine.app");
    const sameBundle = existsSync(variant);
    if (sameBundle) {
      await pointAt(variant);
      await expectBlocked("storage-in-bundle\n");
    }
    const external = sameBundle ? join(root, "Taurinara Engine.app.backup") : variant;
    await mkdir(external);
    await pointAt(external);
    assert.deepEqual(await launch(), { code: 0, output: "ready\n" });
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test("desktop Engine readiness and shutdown", { timeout: 15_000 }, async () => {
  const runtime = await mkdtemp(join(tmpdir(), "taurinara-desktop-"));
  const entry = join(runtime, "packages", "server", "dist");
  const launcher = join(runtime, "launch-engine.mjs");
  const helperPidFile = join(runtime, "helper.pid");
  let helperStopped = false;
  try {
    await mkdir(entry, { recursive: true });
    await copyLauncher(runtime);
    await writeFile(
      join(entry, "index.js"),
      `const http = require("node:http");
const { spawn } = require("node:child_process");
const { writeFileSync } = require("node:fs");
let helperPort;
const server = http.createServer((req, res) => {
  if (helperPort) res.setHeader("x-test-helper-port", helperPort);
  res.end("owned Engine");
});
const ready = () => process.send({ type: "marinara:ready" });
server.listen(Number(process.env.PORT), process.env.HOST, () => {
  if (process.platform === "win32") return ready();
  const helper = spawn(process.execPath, ["-e", \`
    const server = require("node:http").createServer((req, res) => res.end("owned helper"));
    server.listen(0, "127.0.0.1", () => console.log(server.address().port));
  \`], { stdio: ["ignore", "pipe", "ignore"] });
  writeFileSync(process.env.TEST_HELPER_PID_FILE, String(helper.pid));
  helper.stdout.once("data", (chunk) => {
    helperPort = chunk.toString().trim();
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
    const unrelatedPort = unrelated.address().port;
    const unrelatedUrl = `http://127.0.0.1:${unrelatedPort}`;
    const start = (port) =>
      spawn(process.execPath, [launcher], {
        cwd: tmpdir(),
        env: {
          ...process.env,
          DATA_DIR: runtime,
          FILE_STORAGE_DIR: join(runtime, "storage"),
          MARINARA_ENV_FILE: join(runtime, ".env"),
          HOST: "127.0.0.1",
          PORT: String(port),
          TEST_HELPER_PID_FILE: helperPidFile,
        },
        stdio: ["pipe", "pipe", "pipe"],
      });

    try {
      const blocked = start(unrelatedPort);
      let output = "";
      blocked.stdout.setEncoding("utf8").on("data", (chunk) => (output += chunk));
      blocked.stderr.resume();
      const [code] = await once(blocked, "close");
      assert.equal(code, 1);
      assert.equal(output, "");
      assert.equal(await (await fetch(unrelatedUrl)).text(), "unrelated listener");

      const reservation = createServer().listen(0, "127.0.0.1");
      await once(reservation, "listening");
      const { port } = reservation.address();
      reservation.close();
      await once(reservation, "close");
      const engineUrl = `http://127.0.0.1:${port}`;
      const owned = start(port);
      const exited = once(owned, "close");
      owned.stderr.resume();
      const lines = createInterface({ input: owned.stdout });
      let helperUrl;
      try {
        const observed = await Promise.race([once(lines, "line"), exited.then(() => [])]);
        assert.deepEqual(observed, ["ready"]);
        const response = await fetch(engineUrl);
        assert.equal(await response.text(), "owned Engine");
        if (process.platform !== "win32") {
          const helperPort = response.headers.get("x-test-helper-port");
          assert.ok(Number(helperPort) > 0);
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
        helperStopped = true;
      } else {
        console.log("Skipping POSIX process-group cleanup on Windows.");
      }
      await assert.rejects(fetch(engineUrl));
      assert.equal(await (await fetch(unrelatedUrl)).text(), "unrelated listener");
    } finally {
      unrelated.close();
      await once(unrelated, "close");
      if (!helperStopped) {
        try {
          const helperPid = Number(await readFile(helperPidFile, "utf8"));
          if (helperPid > 0) process.kill(helperPid, "SIGKILL");
        } catch (error) {
          if (error.code !== "ENOENT" && error.code !== "ESRCH") throw error;
        }
      }
    }
  } finally {
    await rm(runtime, { recursive: true, force: true });
  }
});

test("the real desktop Engine reports an occupied port before readiness", { timeout: 70_000 }, async () => {
  const runtime = await mkdtemp(join(tmpdir(), "taurinara-desktop-conflict-"));
  const entry = join(runtime, "packages", "server", "dist");
  const launcher = join(runtime, "launch-engine.mjs");
  const unrelated = createServer((req, res) => res.end("unrelated listener"));
  try {
    await mkdir(entry, { recursive: true });
    await copyLauncher(runtime);
    const server = new URL("../../../packages/server/src/index.ts", import.meta.url);
    const serverRequire = createRequire(server);
    const loader = pathToFileURL(serverRequire.resolve("tsx/esm")).href;
    await writeFile(join(entry, "index.js"), `import(${JSON.stringify(server.href)});`, "utf8");

    unrelated.listen(0, "127.0.0.1");
    await once(unrelated, "listening");
    const { port } = unrelated.address();
    const blocked = spawn(process.execPath, ["--import", loader, launcher], {
      cwd: tmpdir(),
      env: {
        ...process.env,
        NODE_ENV: "test",
        HOST: "127.0.0.1",
        PORT: String(port),
        DATA_DIR: join(runtime, "data"),
        FILE_STORAGE_DIR: join(runtime, "storage"),
        MARINARA_ENV_FILE: join(runtime, ".env"),
        MARINARA_NOTICES_ENABLED: "false",
        MARINARA_TLS_DISABLED: "true",
      },
      stdio: ["pipe", "pipe", "pipe"],
    });
    let output = "";
    let errors = "";
    blocked.stdout.setEncoding("utf8").on("data", (chunk) => (output += chunk));
    blocked.stderr.setEncoding("utf8").on("data", (chunk) => (errors += chunk));
    const [code] = await once(blocked, "close");
    assert.equal(code, 1, errors);
    assert.equal(output, "port-in-use\n", errors);
    assert.equal(await (await fetch(`http://127.0.0.1:${port}`)).text(), "unrelated listener");
  } finally {
    if (unrelated.listening) {
      unrelated.close();
      await once(unrelated, "close");
    }
    await rm(runtime, { recursive: true, force: true });
  }
});
