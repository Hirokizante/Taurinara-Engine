// Settings read from the environment: the generation timeouts and the custom agent repositories switch. Each check
// puts the variable back afterwards.
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  DEFAULT_CHAT_GENERATION_TIMEOUT_MS,
  DEFAULT_GAME_DYNAMIC_IMAGE_PROMPT_TIMEOUT_MS,
  getChatGenerationTimeoutMs,
  getGameDynamicImagePromptTimeoutMs,
  isCustomAgentRepositoriesEnabled,
} from "../../../packages/server/src/config/runtime-config.js";

const previousGameDynamicImagePromptTimeout = process.env.GAME_DYNAMIC_IMAGE_PROMPT_TIMEOUT_MS;
try {
  delete process.env.GAME_DYNAMIC_IMAGE_PROMPT_TIMEOUT_MS;
  assert.equal(getGameDynamicImagePromptTimeoutMs(), DEFAULT_GAME_DYNAMIC_IMAGE_PROMPT_TIMEOUT_MS);
  process.env.GAME_DYNAMIC_IMAGE_PROMPT_TIMEOUT_MS = "90000";
  assert.equal(getGameDynamicImagePromptTimeoutMs(), 90_000);
  process.env.GAME_DYNAMIC_IMAGE_PROMPT_TIMEOUT_MS = "999";
  assert.equal(getGameDynamicImagePromptTimeoutMs(), DEFAULT_GAME_DYNAMIC_IMAGE_PROMPT_TIMEOUT_MS);
} finally {
  if (previousGameDynamicImagePromptTimeout === undefined) {
    delete process.env.GAME_DYNAMIC_IMAGE_PROMPT_TIMEOUT_MS;
  } else {
    process.env.GAME_DYNAMIC_IMAGE_PROMPT_TIMEOUT_MS = previousGameDynamicImagePromptTimeout;
  }
}
const originalChatGenerationTimeout = process.env.CHAT_GENERATION_TIMEOUT_MS;
process.env.CHAT_GENERATION_TIMEOUT_MS = "600000";
assert.equal(getChatGenerationTimeoutMs(), 600_000);
process.env.CHAT_GENERATION_TIMEOUT_MS = "0";
assert.equal(getChatGenerationTimeoutMs(), DEFAULT_CHAT_GENERATION_TIMEOUT_MS);
process.env.CHAT_GENERATION_TIMEOUT_MS = "3600001";
assert.equal(getChatGenerationTimeoutMs(), DEFAULT_CHAT_GENERATION_TIMEOUT_MS);
if (originalChatGenerationTimeout === undefined) delete process.env.CHAT_GENERATION_TIMEOUT_MS;
else process.env.CHAT_GENERATION_TIMEOUT_MS = originalChatGenerationTimeout;
const originalCustomRepositoryFlag = process.env.ENABLE_CUSTOM_AGENT_REPOS;
try {
  delete process.env.ENABLE_CUSTOM_AGENT_REPOS;
  assert.equal(isCustomAgentRepositoriesEnabled(), false);
  process.env.ENABLE_CUSTOM_AGENT_REPOS = "true";
  assert.equal(isCustomAgentRepositoriesEnabled(), true);
} finally {
  if (originalCustomRepositoryFlag === undefined) delete process.env.ENABLE_CUSTOM_AGENT_REPOS;
  else process.env.ENABLE_CUSTOM_AGENT_REPOS = originalCustomRepositoryFlag;
}

const scratch = mkdtempSync(join(tmpdir(), "marinara-tls-config-"));
try {
  const envFile = join(scratch, ".env");
  writeFileSync(envFile, "SSL_CERT=cert.pem\nSSL_KEY=key.pem\nMARINARA_TLS_DISABLED=false\n", "utf8");
  // regression-layout: source-path exercise the real runtime configuration in a fresh process.
  const configUrl = new URL("../../../packages/server/src/config/runtime-config.ts", import.meta.url).href;
  const env: NodeJS.ProcessEnv = { ...process.env, MARINARA_ENV_FILE: envFile };
  delete env.SSL_CERT;
  delete env.SSL_KEY;
  for (const [disabled, expectedProtocol] of [
    ["true", "http"],
    ["false", "https"],
  ]) {
    const result = spawnSync(process.execPath, [...process.execArgv, "--input-type=module", "-"], {
      input: `
import assert from "node:assert/strict";
import { getServerProtocol, loadTlsOptions, reloadRuntimeEnv } from ${JSON.stringify(configUrl)};
assert.equal(getServerProtocol(), ${JSON.stringify(expectedProtocol)});
reloadRuntimeEnv();
assert.equal(getServerProtocol(), ${JSON.stringify(expectedProtocol)});
if (${JSON.stringify(expectedProtocol)} === "http") assert.equal(loadTlsOptions(), null);
`,
      env: { ...env, MARINARA_TLS_DISABLED: disabled },
      encoding: "utf8",
      timeout: 10_000,
    });
    assert.equal(result.status, 0, result.stderr || String(result.error));
  }
} finally {
  rmSync(scratch, { recursive: true, force: true });
}
