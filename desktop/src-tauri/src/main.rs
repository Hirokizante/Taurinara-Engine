use std::{
    error::Error,
    io::{self, BufRead, BufReader},
    num::NonZeroU16,
    path::{Path, PathBuf},
    process::{Child, ChildStdout, Command, Stdio},
    sync::Mutex,
    thread,
    time::{Duration, Instant},
};

use tauri::{
    AppHandle, Manager, RunEvent, WebviewUrl, WebviewWindowBuilder, WindowEvent,
    menu::{MenuItem, MenuItemKind},
    webview::NewWindowResponse,
};
use tauri_plugin_dialog::{DialogExt, MessageDialogKind};

mod port;
mod strings {
    include!(concat!(env!("OUT_DIR"), "/desktop_strings.rs"));
}

const NAME: &str = "Taurinara Engine";
const HOST: &str = "127.0.0.1";
const MAIN_WINDOW: &str = "main";
const OPEN_IN_BROWSER: &str = "open-in-browser";

struct Desktop {
    data: PathBuf,
    runtime: PathBuf,
    home: PathBuf,
    engine: Mutex<Option<Engine>>,
    browser_item: MenuItem<tauri::Wry>,
}

impl Desktop {
    fn running_port(&self) -> Option<NonZeroU16> {
        let mut engine = self.engine.lock().expect("Engine process");
        let engine = engine.as_mut()?;
        matches!(engine.child.try_wait(), Ok(None)).then_some(engine.port)
    }
}

struct Engine {
    child: Child,
    port: NonZeroU16,
}

impl Engine {
    fn start(
        runtime: &Path,
        data: &Path,
        home: &Path,
        port: NonZeroU16,
    ) -> io::Result<(Self, ChildStdout)> {
        let mut child = Command::new(runtime.join("node/bin/node"))
            .arg(runtime.join("launch-engine.mjs"))
            .current_dir(runtime)
            .env_clear()
            .env("HOME", home)
            .env("PATH", "/usr/bin:/bin:/usr/sbin:/sbin")
            .env("NODE_ENV", "production")
            .env("UPDATES_APPLY_DISABLED", "true")
            .env("MARINARA_TLS_DISABLED", "true")
            .env("HOST", HOST)
            .env("PORT", port.to_string())
            .env("DATA_DIR", data)
            .env("MARINARA_ENV_FILE", data.join(".env"))
            .stdin(Stdio::piped())
            .stdout(Stdio::piped())
            .spawn()?;
        let output = child.stdout.take().expect("Engine readiness pipe");
        Ok((Self { child, port }, output))
    }

    fn stop(self) {
        let mut child = self.child;
        drop(child.stdin.take());
        // The launcher asks the Engine to flush and stop before enforcing its own 10-second limit.
        let deadline = Instant::now() + Duration::from_secs(12);
        while matches!(child.try_wait(), Ok(None)) && Instant::now() < deadline {
            thread::sleep(Duration::from_millis(50));
        }
        if !matches!(child.try_wait(), Ok(Some(_))) {
            let _ = child.kill();
            let _ = child.wait();
        }
    }
}

fn show_error(app: &AppHandle, detail: &str) {
    let handle = app.clone();
    app.dialog()
        .message(format!("{}\n\n{detail}", strings::STARTUP_FAILED))
        .kind(MessageDialogKind::Error)
        .title(NAME)
        .show(move |_| handle.exit(1));
}

fn engine_url(port: NonZeroU16) -> tauri::Url {
    format!("http://{HOST}:{port}")
        .parse()
        .expect("Loopback URL")
}

fn open_window(app: &AppHandle, url: tauri::Url) -> tauri::Result<()> {
    let origin = url.origin();
    // The default WKWebView data store uses the bundle identity across app replacements.
    WebviewWindowBuilder::new(app, MAIN_WINDOW, WebviewUrl::External(url))
        .title(NAME)
        .inner_size(1200.0, 800.0)
        .disable_drag_drop_handler()
        .on_navigation(move |url| url.origin() == origin)
        .on_new_window(|_, _| NewWindowResponse::Deny)
        .build()?;
    Ok(())
}

fn start_engine(app: &AppHandle, port: NonZeroU16, remember: bool) -> io::Result<()> {
    let desktop = app.state::<Desktop>();
    let (engine, output) = Engine::start(&desktop.runtime, &desktop.data, &desktop.home, port)?;
    *desktop.engine.lock().expect("Engine process") = Some(engine);
    let handle = app.clone();
    thread::spawn(move || watch_engine(handle, output, port, remember));
    Ok(())
}

fn watch_engine(app: AppHandle, output: ChildStdout, port: NonZeroU16, remember: bool) {
    let mut output = BufReader::new(output);
    let mut message = String::new();
    let status = output.read_line(&mut message).map(|_| message);
    let handle = app.clone();
    if status.as_deref().ok() != Some("ready\n") {
        let _ = app.run_on_main_thread(move || {
            let desktop = handle.state::<Desktop>();
            if let Some(engine) = desktop.engine.lock().expect("Engine process").take() {
                engine.stop();
            }
            let status = status.as_deref().unwrap_or_default().trim();
            if let Some((stored, supported)) = status
                .strip_prefix("storage-too-new ")
                .and_then(|formats| formats.split_once(' '))
            {
                let detail = strings::STORAGE_TOO_NEW
                    .replace("{{stored}}", stored)
                    .replace("{{supported}}", supported);
                show_error(&handle, &detail);
            } else if status == "log-unavailable" {
                show_error(&handle, strings::LOG_UNAVAILABLE);
            } else if status == "storage-in-bundle" {
                show_error(&handle, strings::STORAGE_IN_BUNDLE);
            } else if status == "storage-unverified" {
                show_error(&handle, strings::STORAGE_UNVERIFIED);
            } else if status == "port-in-use" {
                if let Some(selected) = port::choose(port) {
                    if let Err(error) = start_engine(&handle, selected, true) {
                        show_error(&handle, &error.to_string());
                    }
                } else {
                    handle.exit(0);
                }
            } else {
                let log = desktop.data.join("engine.log");
                let detail = strings::STOPPED_BEFORE_READY
                    .replace("{{port}}", &port.to_string())
                    .replace("{{log}}", &log.to_string_lossy());
                show_error(&handle, &detail);
            }
        });
        return;
    }

    if app
        .run_on_main_thread(move || {
            let desktop = handle.state::<Desktop>();
            if desktop.running_port().is_none() {
                return;
            }
            if remember && let Err(error) = port::save(&desktop.data, port) {
                let detail = strings::PORT_SAVE_FAILED.replace("{{port}}", &port.to_string());
                show_error(&handle, &format!("{detail}\n\n{error}"));
                return;
            }
            if let Err(error) = open_window(&handle, engine_url(port))
                .and_then(|()| desktop.browser_item.set_enabled(true))
            {
                show_error(&handle, &error.to_string());
            }
        })
        .is_err()
    {
        return;
    }

    // EOF means the launcher exited. Close the webview if its Engine goes away.
    let _ = io::copy(&mut output, &mut io::sink());
    let desktop = app.state::<Desktop>();
    if desktop.engine.lock().expect("Engine process").is_some() {
        app.exit(1);
    }
}

fn setup(app: &AppHandle) -> Result<(), Box<dyn Error>> {
    let paths = app.path();
    let data = paths.data_dir()?.join(NAME);
    let port = port::load(&data)?;
    let menu = app.menu().ok_or("Missing application menu")?;
    let file = menu
        .items()?
        .into_iter()
        .find_map(|item| match item {
            MenuItemKind::Submenu(menu) if menu.text().ok().as_deref() == Some("File") => {
                Some(menu)
            }
            _ => None,
        })
        .ok_or("Missing File menu")?;
    let browser_item = MenuItem::with_id(
        app,
        OPEN_IN_BROWSER,
        strings::OPEN_IN_BROWSER,
        false,
        None::<&str>,
    )?;
    file.prepend(&browser_item)?;

    app.manage(Desktop {
        data,
        runtime: paths.resource_dir()?.join("engine"),
        home: paths.home_dir()?,
        engine: Mutex::new(None),
        browser_item,
    });
    Ok(start_engine(app, port, false)?)
}

fn open_in_browser(app: &AppHandle) {
    let desktop = app.state::<Desktop>();
    if let Some(port) = desktop.running_port()
        && app.get_webview_window(MAIN_WINDOW).is_some()
        && !Command::new("/usr/bin/open")
            .arg(engine_url(port).as_str())
            .status()
            .is_ok_and(|status| status.success())
    {
        app.dialog()
            .message(strings::BROWSER_OPEN_FAILED.replace("{{url}}", engine_url(port).as_str()))
            .kind(MessageDialogKind::Error)
            .title(NAME)
            .show(|_| {});
    }
}

fn main() {
    tauri::Builder::default()
        .plugin(tauri_plugin_dialog::init())
        .on_menu_event(|app, event| {
            if event.id() == OPEN_IN_BROWSER {
                open_in_browser(app);
            }
        })
        .on_window_event(|window, event| {
            if window.label() == MAIN_WINDOW
                && let WindowEvent::CloseRequested { api, .. } = event
            {
                // Keep the mounted client so a Dock reopen resumes the same session.
                api.prevent_close();
                if let Err(error) = window.hide() {
                    eprintln!("Could not hide {NAME}: {error}");
                }
            }
        })
        .setup(|app| {
            if let Err(error) = setup(app.handle()) {
                show_error(app.handle(), &error.to_string());
            }
            Ok(())
        })
        .build(tauri::generate_context!())
        .expect("Build Taurinara Engine shell")
        .run(|app, event| match event {
            RunEvent::Reopen { .. } => {
                if let Some(window) = app.get_webview_window(MAIN_WINDOW)
                    && let Err(error) = window
                        .show()
                        .and_then(|()| window.unminimize())
                        .and_then(|()| window.set_focus())
                {
                    eprintln!("Could not reopen {NAME}: {error}");
                }
            }
            RunEvent::Exit => {
                if let Some(desktop) = app.try_state::<Desktop>()
                    && let Some(engine) = desktop.engine.lock().expect("Engine process").take()
                {
                    engine.stop();
                }
            }
            _ => {}
        });
}
