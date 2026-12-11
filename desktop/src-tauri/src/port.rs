use std::{
    fs::{self, OpenOptions},
    io::{self, Write},
    num::NonZeroU16,
    os::unix::fs::OpenOptionsExt,
    path::Path,
};

use objc2::MainThreadMarker;
use objc2_app_kit::{
    NSAccessibility, NSAlert, NSAlertFirstButtonReturn, NSAlertStyle, NSTextField,
};
use objc2_foundation::{NSPoint, NSRect, NSSize, NSString};

use crate::strings;

const DEFAULT_PORT: NonZeroU16 = NonZeroU16::new(17860).unwrap();
const PORT_FILE: &str = "desktop-port";

fn browser_port(port: NonZeroU16) -> bool {
    // HTTP(S) clients block these ports even when the Engine can bind them.
    // https://fetch.spec.whatwg.org/#port-blocking
    port.get() >= 1024
        && !matches!(
            port.get(),
            1719 | 1720 | 1723 | 2049 | 3659 | 4045 | 4190 | 5060 | 5061 | 6000 | 6566 | 6665
                ..=6669 | 6679 | 6697 | 10080
        )
}

fn parse(value: &str) -> Option<NonZeroU16> {
    value.trim().parse().ok().filter(|port| browser_port(*port))
}

pub fn load(data: &Path) -> io::Result<NonZeroU16> {
    let path = data.join(PORT_FILE);
    match fs::read(&path) {
        Ok(value) => std::str::from_utf8(&value)
            .ok()
            .and_then(parse)
            .ok_or_else(|| {
                let detail =
                    strings::INVALID_SAVED_PORT.replace("{{path}}", &path.to_string_lossy());
                io::Error::new(io::ErrorKind::InvalidData, detail)
            }),
        Err(error) if error.kind() == io::ErrorKind::NotFound => Ok(DEFAULT_PORT),
        Err(error) => Err(error),
    }
}

pub fn save(data: &Path, port: NonZeroU16) -> io::Result<()> {
    let temp = data.join(format!("{PORT_FILE}.{}.tmp", std::process::id()));
    let mut file = OpenOptions::new()
        .write(true)
        .create_new(true)
        .mode(0o600)
        .open(&temp)?;
    let result = (|| {
        writeln!(file, "{port}")?;
        file.sync_all()?;
        fs::rename(&temp, data.join(PORT_FILE))
    })();
    if result.is_err() {
        let _ = fs::remove_file(&temp);
    }
    result
}

pub fn choose(occupied: NonZeroU16) -> Option<NonZeroU16> {
    let main = MainThreadMarker::new().expect("Port selection runs on the main thread");
    let alert = NSAlert::new(main);
    alert.setAlertStyle(NSAlertStyle::Warning);
    alert.setMessageText(&NSString::from_str(
        &strings::PORT_IN_USE.replace("{{port}}", &occupied.to_string()),
    ));
    alert.setInformativeText(&NSString::from_str(strings::CHOOSE_PORT));
    alert.addButtonWithTitle(&NSString::from_str(strings::USE_PORT));
    alert.addButtonWithTitle(&NSString::from_str(strings::QUIT));

    let field = NSTextField::new(main);
    field.setFrame(NSRect::new(
        NSPoint::new(0.0, 0.0),
        NSSize::new(180.0, 24.0),
    ));
    field.setAccessibilityLabel(Some(&NSString::from_str(strings::PORT_LABEL)));
    let suggested = occupied
        .checked_add(1)
        .filter(|port| browser_port(*port))
        .unwrap_or(DEFAULT_PORT);
    field.setStringValue(&NSString::from_str(&suggested.to_string()));
    alert.setAccessoryView(Some(&field));
    alert.window().setInitialFirstResponder(Some(&field));

    while alert.runModal() == NSAlertFirstButtonReturn {
        if let Some(port) = parse(&field.stringValue().to_string())
            && port != occupied
        {
            return Some(port);
        }
        alert.setInformativeText(&NSString::from_str(strings::INVALID_PORT));
    }
    None
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn remembers_a_browser_compatible_port() -> io::Result<()> {
        let dir = std::env::temp_dir().join(format!("taurinara-port-test-{}", std::process::id()));
        let path = dir.join(PORT_FILE);
        fs::create_dir(&dir)?;
        let result = (|| {
            let default = load(&dir)?;
            let selected = NonZeroU16::new(17881).unwrap();
            save(&dir, selected)?;
            let remembered = load(&dir)?;
            fs::write(&path, "6000\n")?;
            let blocked = load(&dir);
            fs::remove_file(&path)?;
            Ok::<_, io::Error>((default, remembered, blocked, load(&dir)?))
        })();
        fs::remove_dir_all(&dir)?;
        let (default, remembered, blocked, reset) = result?;
        assert_eq!(default.get(), 17860);
        assert_eq!(remembered.get(), 17881);
        let error = blocked.unwrap_err();
        assert_eq!(error.kind(), io::ErrorKind::InvalidData);
        assert!(error.to_string().contains(path.to_string_lossy().as_ref()));
        assert!(error.to_string().contains("use the default port"));
        assert_eq!(reset, default);
        Ok(())
    }
}
