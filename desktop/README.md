# Taurinara Engine for Apple Silicon

Taurinara Engine runs the production Marinara client and server in a macOS app. It uses HTTP on loopback port 17860 by default. Its listener ignores `SSL_CERT` and `SSL_KEY` in the desktop `.env`. The home screen opens before you set up a provider or download a model.

## Build and install

On an Apple Silicon Mac running macOS 13.5 or later, install the Xcode Command Line Tools, stable Rust with Cargo, and arm64 Node.js 24 with Corepack. Run this command from the fork checkout. The build needs internet access to fetch its dependencies and bundled Node runtime.

```sh
./desktop/build-macos.sh
```

Copy `desktop/src-tauri/target/aarch64-apple-darwin/release/bundle/macos/Taurinara Engine.app` to **Applications** and open it from Finder. The build is ad hoc signed for local use. The installed app carries its own Node runtime and works without a checkout or developer tools.

## Data and startup

The desktop Engine stores chats, files, its encryption key, and its runtime settings in `~/Library/Application Support/Taurinara Engine`. The source launcher uses its own data folder and can run on port 7860 at the same time.

Closing the Mac window leaves the Engine running. Browser sessions and active generations can continue, and clicking the Dock icon brings back the same window. Press ⌘Q to quit the app and give the Engine time to save and stop its helpers.

## Replace the app

Open **Settings → Advanced → Server & Updates** to see the installed Taurinara build. Choose **File → Open in Browser**, then **Settings → Data → Backup & Restore → Download Backup**. Save the full backup before you replace the app. The first time you open 2.5.4, it upgrades your data to storage format 13. To go back to 2.5.3, you’ll need to restore that backup.

Get a newer build of this fork that supports your storage format. Click Taurinara Engine in the Dock and press ⌘Q. Wait for the app to quit, then replace **Taurinara Engine.app** in **Applications**. Open it from Finder and check the build again.

Leave the Taurinara folder in Application Support in place. It holds your chats, media, settings and encryption key. Keep the same bundle identifier and port so that WebKit can reopen unsent drafts. Replacing the app leaves your Git checkout alone.

If the app reports that your data uses a newer storage format, reopen it with the build that last saved your data or a compatible newer build. Keep the storage files and their version numbers intact.

If you set `FILE_STORAGE_DIR` or `MARINARA_FILE_STORAGE_DIR` in the desktop `.env`, check where your files live before you replace the app. Relative paths start in the bundled server folder. If the storage folder is inside the app, quit Taurinara, copy the folder outside the app and set `FILE_STORAGE_DIR` to the full path of the copy. Reopen Taurinara and verify your chats before replacing the original app.

## Connection and startup problems

If another process is listening on the desktop port, the app names the port and leaves the other process running. Enter another port and click **Use Port**. Taurinara remembers the new port after the Engine starts. Your saved chats stay available across port changes. WebKit keeps unsent drafts with the port where you typed them.

Choose **File** → **Open in Browser** to open the running desktop Engine in your default browser. Use the browser for exports, backups, or workflows that open a second window. For other startup errors, see `engine.log` in the Application Support folder.

## Verify an installed build

Copy build A to Applications on an Apple Silicon Mac with no checkout, Node.js, or pnpm. Launch it from Finder. Start a Conversation, add a chat connection when prompted, and give the chat a recognizable title. Type an unsent message in the Mac window. Start a generation in a browser connected to the Engine. While the generation is still in progress, close the Mac window and check that the reply finishes in the browser. Click the Dock icon and confirm that the window shows the same chat and draft and that only one desktop Engine is running.

Press ⌘Q and verify that the listener on port 17860 stops and the app's helpers exit. Replace build A with build B, then open it from Finder. Check that **Settings → Advanced → Server & Updates** shows build B and that the chat and unsent message are still present.

In a disposable Mac account, save a chat with an image. Quit and open an older build that includes the storage check and supports only an earlier format. Verify that it reports both format numbers and leaves the Application Support folder unchanged. Reopen the compatible build and check the chat and image.

Run the development checkout on port 7860 and save a chat with a different title. Quit the desktop app and start a separate HTTP listener on the configured desktop port (`127.0.0.1:17860` on a fresh profile). Reopen the app from Finder and confirm that the dialog names the occupied port. Enter a free port and click **Use Port**. Confirm that the desktop chat opens and the separate listener still serves its own page.

Choose **File** → **Open in Browser**. Check that the browser opens the selected port and shows the desktop chat. Quit the app and verify that the development checkout still serves its chat. Launch Taurinara again and check that it uses the selected port.
