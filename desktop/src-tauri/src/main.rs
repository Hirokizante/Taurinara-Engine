use std::{
    error::Error,
    fs::{DirBuilder, OpenOptions},
    io::{self, BufRead, BufReader, Write},
    os::unix::fs::{DirBuilderExt, OpenOptionsExt},
    path::Path,
    process::{Child, ChildStdout, Command, Stdio},
    sync::{
        Mutex,
        atomic::{AtomicBool, Ordering},
    },
    thread,
    time::{Duration, Instant},
};

use tauri::{
    AppHandle, Manager, RunEvent, WebviewUrl, WebviewWindowBuilder, WindowEvent,
    webview::NewWindowResponse,
};
use tauri_plugin_dialog::{DialogExt, MessageDialogKind};

const NAME: &str = "Taurinara Engine";
const HOST: &str = "127.0.0.1";
const PORT: &str = "17860";
const MAIN_WINDOW: &str = "main";

struct Engine {
    child: Mutex<Child>,
    stopping: AtomicBool,
}

impl Engine {
    fn start(runtime: &Path, data: &Path, home: &Path) -> io::Result<(Self, ChildStdout)> {
        DirBuilder::new().recursive(true).mode(0o700).create(data)?;
        let mut log = OpenOptions::new()
            .create(true)
            .append(true)
            .mode(0o600)
            .open(data.join("engine.log"))?;
        writeln!(log, "\nStarting {NAME} on {HOST}:{PORT}")?;

        let mut child = Command::new(runtime.join("node/bin/node"))
            .arg(runtime.join("launch-engine.mjs"))
            .current_dir(data)
            .env_clear()
            .env("HOME", home)
            .env("PATH", "/usr/bin:/bin:/usr/sbin:/sbin")
            .env("NODE_ENV", "production")
            .env("UPDATES_APPLY_DISABLED", "true")
            .env("MARINARA_TLS_DISABLED", "true")
            .env("HOST", HOST)
            .env("PORT", PORT)
            .env("DATA_DIR", data)
            .env("MARINARA_ENV_FILE", data.join(".env"))
            .stdin(Stdio::piped())
            .stdout(Stdio::piped())
            .stderr(log)
            .spawn()?;
        let output = child.stdout.take().expect("Engine readiness pipe");
        let engine = Self {
            child: Mutex::new(child),
            stopping: AtomicBool::new(false),
        };
        Ok((engine, output))
    }

    fn stop(&self) {
        self.stopping.store(true, Ordering::Relaxed);
        let mut child = self.child.lock().expect("Engine process");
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
        .message(format!(
            "Could not open {NAME} on {HOST}:{PORT}.\n\n{detail}"
        ))
        .kind(MessageDialogKind::Error)
        .title(NAME)
        .show(move |_| handle.exit(1));
}

fn open_window(app: &AppHandle) -> Result<(), Box<dyn Error>> {
    let url: tauri::Url = format!("http://{HOST}:{PORT}").parse()?;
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

fn watch_engine(app: AppHandle, output: ChildStdout, log: &Path) {
    let mut output = BufReader::new(output);
    let mut message = String::new();
    let ready = output.read_line(&mut message).is_ok() && message == "ready\n";
    let state = app.state::<Engine>();
    if state.stopping.load(Ordering::Relaxed) {
        return;
    }
    if !ready {
        show_error(
            &app,
            &format!(
                "The Engine stopped before it was ready. See {} for details.",
                log.display()
            ),
        );
        return;
    }

    let handle = app.clone();
    if app
        .run_on_main_thread(move || {
            if !handle.state::<Engine>().stopping.load(Ordering::Relaxed)
                && let Err(error) = open_window(&handle)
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
    if !state.stopping.load(Ordering::Relaxed) {
        app.exit(1);
    }
}

fn start_engine(app: &tauri::App) -> Result<(), Box<dyn Error>> {
    let paths = app.path();
    let data = paths.data_dir()?.join(NAME);
    let (engine, output) = Engine::start(
        &paths.resource_dir()?.join("engine"),
        &data,
        &paths.home_dir()?,
    )?;
    app.manage(engine);
    let handle = app.handle().clone();
    thread::spawn(move || watch_engine(handle, output, &data.join("engine.log")));
    Ok(())
}

fn main() {
    tauri::Builder::default()
        .plugin(tauri_plugin_dialog::init())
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
            if let Err(error) = start_engine(app) {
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
                if let Some(engine) = app.try_state::<Engine>() {
                    engine.stop();
                }
            }
            _ => {}
        });
}
