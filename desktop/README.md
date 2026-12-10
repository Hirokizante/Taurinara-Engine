# Taurinara Engine for Apple Silicon

Taurinara Engine runs the production Marinara client and server in a macOS app. The first launch uses port 17860 on loopback. You can create and save a chat before setting up a provider or downloading a model.

## Build and install

On an Apple Silicon Mac, install the Xcode Command Line Tools, stable Rust with Cargo, and arm64 Node.js 24 with Corepack. Run this command from the fork checkout. The build needs internet access to fetch its dependencies and bundled Node runtime.

```sh
./desktop/build-macos.sh
```

Copy `desktop/src-tauri/target/aarch64-apple-darwin/release/bundle/macos/Taurinara Engine.app` to **Applications** and open it from Finder. The build is ad hoc signed for local use. The installed app carries its own Node runtime and works without a checkout or developer tools.

## Data and startup

The desktop Engine stores chats, files, its encryption key, and its runtime settings in `~/Library/Application Support/Taurinara Engine`. The source launcher uses its own data folder and can run on port 7860 at the same time.

If the app reports a startup error, open `engine.log` in that Application Support folder. If another process is listening on port 17860, the app leaves it running. Free the port before launching Taurinara Engine again.

## Verify an installed build

Copy the app to Applications on an Apple Silicon Mac with no checkout, Node.js, or pnpm. Launch it from Finder, create a Conversation chat, and give it a recognizable title. Quit the app, reopen it, and check that the chat is still in the sidebar. Its record should also be present under `~/Library/Application Support/Taurinara Engine/storage`.

Quit the app and start a separate HTTP listener on `127.0.0.1:17860`. Reopen the app from Finder. It should display a startup error while the separate listener continues serving its own page.
