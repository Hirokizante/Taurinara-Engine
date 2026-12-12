use std::{env, fs, io::Write, path::PathBuf};

fn main() {
    // The native shell needs these strings before the Engine and client can start.
    const CATALOG: &str = "../../packages/client/src/localization/locales/en.json";
    println!("cargo:rerun-if-changed={CATALOG}");
    let english: serde_json::Value =
        serde_json::from_str(&fs::read_to_string(CATALOG).unwrap()).unwrap();
    let output = PathBuf::from(env::var_os("OUT_DIR").unwrap()).join("desktop_strings.rs");
    let mut output = fs::File::create(output).unwrap();
    for (constant, key) in [
        ("BROWSER_OPEN_FAILED", "desktop.browserOpenFailed"),
        ("CHOOSE_PORT", "desktop.choosePort"),
        ("INVALID_PORT", "desktop.invalidPort"),
        ("INVALID_SAVED_PORT", "desktop.invalidSavedPort"),
        ("LOG_UNAVAILABLE", "desktop.logUnavailable"),
        ("OPEN_IN_BROWSER", "desktop.openInBrowser"),
        ("PORT_IN_USE", "desktop.portInUse"),
        ("PORT_LABEL", "desktop.portLabel"),
        ("PORT_SAVE_FAILED", "desktop.portSaveFailed"),
        ("QUIT", "desktop.quit"),
        ("STARTUP_FAILED", "desktop.startupFailed"),
        ("STOPPED_BEFORE_READY", "desktop.stoppedBeforeReady"),
        ("STORAGE_IN_BUNDLE", "desktop.storageInBundle"),
        ("STORAGE_TOO_NEW", "desktop.storageTooNew"),
        ("STORAGE_UNVERIFIED", "desktop.storageUnverified"),
        ("USE_PORT", "desktop.usePort"),
    ] {
        let text = english[key]
            .as_str()
            .unwrap_or_else(|| panic!("Missing localization key {key}"));
        writeln!(output, "pub const {constant}: &str = {text:?};").unwrap();
    }
    tauri_build::build();
}
