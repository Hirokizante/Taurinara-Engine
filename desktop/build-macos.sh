#!/bin/bash
set -euo pipefail

if [[ "$(uname -s)-$(node -p process.arch)" != Darwin-arm64 ]]; then
  echo "Build Taurinara Engine on macOS using arm64 Node.js." >&2
  exit 1
fi

desktop="$(cd -- "$(dirname -- "$0")" && pwd)"
cd "$desktop/.."
runtime="$desktop/.runtime"
download="$(mktemp -d)"
trap 'rm -rf -- "$download"' EXIT

corepack pnpm install --frozen-lockfile
corepack pnpm build

rm -rf -- "$runtime"
corepack pnpm --filter @marinara-engine/server --prod deploy "$runtime/packages/server"
mkdir -p "$runtime/packages/client"
ditto packages/client/dist "$runtime/packages/client/dist"
ditto docs "$runtime/docs"
cp LICENSE "$runtime/LICENSE"
cp desktop/launch-engine.mjs storage-format.json "$runtime/"
mkdir "$runtime/scripts"
cp scripts/protect-launcher-data.mjs "$runtime/scripts/"

# Use the published arm64 binary, independent of the Node used for the build.
node_version=24.24.0
node_sha256=a729e07b7a04780eaf657544ab0a6d6c25a64a06f835cbc4caf50d9fe4126e14
archive="$download/node.tar.gz"
curl --proto '=https' -fsSL "https://nodejs.org/dist/v$node_version/node-v$node_version-darwin-arm64.tar.gz" -o "$archive"
echo "$node_sha256  $archive" | shasum --algorithm 256 --check
mkdir "$runtime/node"
tar -xzf "$archive" -C "$runtime/node" --strip-components 1 \
  "node-v$node_version-darwin-arm64/bin/node" "node-v$node_version-darwin-arm64/LICENSE"

cd "$desktop"
corepack pnpm dlx @tauri-apps/cli@2.13.0 build --target aarch64-apple-darwin -- --locked
