//! The files the viewer exports. It saves them as downloads, and WebView2 on Windows does the
//! rest. The web views on macOS and Linux need the app's help.

use tauri::webview::DownloadEvent;
use tauri::{Manager, Runtime, Webview};

use crate::tell;

const SAVE_FAILED: &str = "Atlas couldn't save that file.";

/// WebKitGTK gives up when the Downloads folder already has a file of that name. With a handler
/// in place, wry finds a name that is free. The folder then opens, to show where the file went.
#[cfg(target_os = "linux")]
pub fn handler<R: Runtime>() -> impl Fn(Webview<R>, DownloadEvent<'_>) -> bool + Send + Sync {
    use tauri_plugin_opener::OpenerExt;

    |webview, event| {
        let app = webview.app_handle();
        match event {
            DownloadEvent::Finished { success: true, path: Some(file), .. } => {
                let _ = app.opener().reveal_item_in_dir(file);
            }
            DownloadEvent::Finished { success: false, .. } => {
                tell(
                    app,
                    SAVE_FAILED,
                    "Check that your Downloads folder has space, then try again.",
                );
            }
            _ => {}
        }
        true
    }
}

/// WKWebView drops a download that the app doesn't handle, and an app from the Mac App Store may
/// only write where the person says. So the file goes to a temporary folder first, and a save
/// panel then asks where to keep it.
#[cfg(target_os = "macos")]
pub fn handler<R: Runtime>() -> impl Fn(Webview<R>, DownloadEvent<'_>) -> bool + Send + Sync {
    use std::collections::HashMap;
    use std::path::PathBuf;
    use std::sync::Mutex;

    // The event for a finished download doesn't say where the file is.
    let running: Mutex<HashMap<tauri::Url, PathBuf>> = Mutex::default();
    move |webview, event| {
        let app = webview.app_handle();
        match event {
            DownloadEvent::Requested { url, destination } => match macos::temporary(destination) {
                Ok(file) => {
                    destination.clone_from(&file);
                    running.lock().unwrap().insert(url, file);
                }
                Err(_) => {
                    tell(app, SAVE_FAILED, "Check that this Mac has space, then try again.");
                    return false;
                }
            },
            DownloadEvent::Finished { url, success, .. } => {
                // Not in the `if let` itself: the lock would last as long as the save panel.
                let file = running.lock().unwrap().remove(&url);
                if let Some(file) = file {
                    if !success {
                        tell(app, SAVE_FAILED, "Check that this Mac has space, then try again.");
                    } else if macos::keep(&file).is_err() {
                        tell(app, SAVE_FAILED, "Choose another folder and try again.");
                    }
                    let _ = std::fs::remove_dir_all(file.parent().unwrap());
                }
            }
            _ => {}
        }
        true
    }
}

#[cfg(target_os = "macos")]
mod macos {
    use std::path::{Path, PathBuf};
    use std::time::{SystemTime, UNIX_EPOCH};
    use std::{env, fs, io};

    use objc2::MainThreadMarker;
    use objc2_app_kit::{NSModalResponseOK, NSSavePanel};
    use objc2_foundation::NSString;

    /// The same file name in a new folder of its own.
    pub fn temporary(destination: &Path) -> io::Result<PathBuf> {
        let now = SystemTime::now().duration_since(UNIX_EPOCH).unwrap_or_default().as_nanos();
        let folder = env::temp_dir().join(format!("companion-atlas-{now}"));
        fs::create_dir(&folder)?;
        Ok(folder.join(destination.file_name().unwrap_or("Atlas export".as_ref())))
    }

    /// Ask where to keep `file`, and put a copy there. The panel itself asks before it replaces
    /// a file. Closing the panel is not a failure. WebKit calls this, not the event loop, so it
    /// may wait for the answer (see `tell`).
    pub fn keep(file: &Path) -> io::Result<()> {
        let main_thread = MainThreadMarker::new().expect("WebKit calls on the main thread");
        let panel = NSSavePanel::savePanel(main_thread);
        let name = file.file_name().unwrap_or_default().to_string_lossy();
        panel.setNameFieldStringValue(&NSString::from_str(&name));
        if panel.runModal() != NSModalResponseOK {
            return Ok(());
        }
        let chosen =
            panel.URL().and_then(|url| url.to_file_path()).ok_or(io::ErrorKind::InvalidInput)?;
        io::copy(&mut fs::File::open(file)?, &mut fs::File::create(chosen)?).map(drop)
    }

    #[cfg(test)]
    mod tests {
        use super::*;

        #[test]
        fn exports_of_one_name_never_meet() {
            let wanted = Path::new("/Users/someone/Downloads/my-trip.kml");
            let (first, second) = (temporary(wanted).unwrap(), temporary(wanted).unwrap());
            assert_eq!(first.file_name(), wanted.file_name());
            assert_ne!(first, second);
            for file in [first, second] {
                assert!(!file.exists());
                fs::remove_dir(file.parent().unwrap()).unwrap();
            }
        }
    }
}
