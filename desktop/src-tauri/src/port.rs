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

const DEFAULT_PORT: NonZeroU16 = NonZeroU16::new(17860).unwrap();
const PORT_FILE: &str = "desktop-port";

pub fn load(data: &Path) -> io::Result<NonZeroU16> {
    let path = data.join(PORT_FILE);
    match fs::read_to_string(&path) {
        Ok(value) => value.trim().parse().map_err(|error| {
            io::Error::new(
                io::ErrorKind::InvalidData,
                format!("{}: {error}", path.display()),
            )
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
    alert.setMessageText(&NSString::from_str(&format!(
        "Port {occupied} is already in use"
    )));
    alert.setInformativeText(&NSString::from_str(
        "Enter a different port for Taurinara Engine.",
    ));
    alert.addButtonWithTitle(&NSString::from_str("Use Port"));
    alert.addButtonWithTitle(&NSString::from_str("Quit"));

    let field = NSTextField::new(main);
    field.setFrame(NSRect::new(
        NSPoint::new(0.0, 0.0),
        NSSize::new(180.0, 24.0),
    ));
    field.setAccessibilityLabel(Some(&NSString::from_str("Port")));
    let suggested = occupied.checked_add(1).unwrap_or(DEFAULT_PORT);
    field.setStringValue(&NSString::from_str(&suggested.to_string()));
    alert.setAccessoryView(Some(&field));
    alert.window().setInitialFirstResponder(Some(&field));

    while alert.runModal() == NSAlertFirstButtonReturn {
        if let Ok(port) = field.stringValue().to_string().trim().parse::<NonZeroU16>()
            && port != occupied
        {
            return Some(port);
        }
        alert.setInformativeText(&NSString::from_str(
            "Enter a different port from 1 to 65535.",
        ));
    }
    None
}
