# Taurinara Engine for Apple Silicon

Taurinara Engine runs the production Marinara client and server in a macOS app. The app uses HTTP on loopback port 17860. Its listener ignores `SSL_CERT` and `SSL_KEY` in the desktop `.env`. The home screen opens before you set up a provider or download a model.

## Build and install

On an Apple Silicon Mac running macOS 13.5 or later, install the Xcode Command Line Tools, stable Rust with Cargo, and arm64 Node.js 24 with Corepack. Run this command from the fork checkout. The build needs internet access to fetch its dependencies and bundled Node runtime.

```sh
./desktop/build-macos.sh
```

Copy `desktop/src-tauri/target/aarch64-apple-darwin/release/bundle/macos/Taurinara Engine.app` to **Applications** and open it from Finder. The build is ad hoc signed for local use. The installed app carries its own Node runtime and works without a checkout or developer tools.

## Data and startup

The desktop Engine stores chats, files, its encryption key, and its runtime settings in `~/Library/Application Support/Taurinara Engine`. The source launcher uses its own data folder and can run on port 7860 at the same time.

If the app reports a startup error, open `engine.log` in that Application Support folder. If another process is listening on port 17860, the app leaves it running. Free the port before launching Taurinara Engine again. To restart the desktop Engine, quit and reopen the app. For exports, backups, or workflows that open a second window, use your browser at `http://127.0.0.1:17860` while the app is running.

## Verify an installed build

Copy the app to Applications on an Apple Silicon Mac with no checkout, Node.js, or pnpm. Launch it from Finder. Start a new Conversation and add a chat connection when prompted. Give the chat a recognizable title. Quit and reopen the app. The chat should still appear in the sidebar. Its record should also be present under `~/Library/Application Support/Taurinara Engine/storage`.

Quit the app and start a separate HTTP listener on `127.0.0.1:17860`. Reopen the app from Finder. It should display a startup error while the separate listener continues serving its own page.
