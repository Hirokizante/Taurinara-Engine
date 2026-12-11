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

Closing the Mac window leaves the Engine running. Browser sessions and active generations can continue, and clicking the Dock icon brings back the same window. Press ⌘Q to quit the app and give the Engine time to save and stop its helpers.

To install a new build, quit Taurinara Engine, replace the app in **Applications**, and open it from Finder. Chats stay in Application Support. The app keeps unsent message text in its persistent WebKit website data for `http://127.0.0.1:17860`. Keep the bundle identifier and the webview origin the same when packaging a replacement build so it can reopen those drafts.

If the app reports a startup error, open `engine.log` in that Application Support folder. If another process is listening on port 17860, the app leaves it running. Free the port before launching Taurinara Engine again. For exports, backups, or workflows that open a second window, use your browser at `http://127.0.0.1:17860` while the app is running.

## Verify an installed build

Copy build A to Applications on an Apple Silicon Mac with no checkout, Node.js, or pnpm. Launch it from Finder. Start a Conversation, add a chat connection when prompted, and give the chat a recognizable title. Type an unsent message in the Mac window. Start a generation in a browser connected to the Engine. While the generation is still in progress, close the Mac window and check that the reply finishes in the browser. Click the Dock icon and confirm that the window shows the same chat and draft and that only one desktop Engine is running.

Press ⌘Q and verify that the listener on port 17860 stops and the app's helpers exit. Replace build A with build B, then open it from Finder. Check that the chat and unsent message are still present.

Quit the app and start a separate HTTP listener on `127.0.0.1:17860`. Reopen the app from Finder. It should display a startup error while the separate listener continues serving its own page.
