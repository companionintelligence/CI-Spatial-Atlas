//! Map files opened from outside the page: with a double click, Open With, File > Open, or a name
//! on the command line. They wait here until the page takes them.
//!
//! The page can only ask for the next one. It never names a path, so this gives it no way to
//! read anything else.

use std::collections::VecDeque;
use std::fs::File;
use std::io::{self, Read};
use std::path::{Path, PathBuf};
use std::sync::Mutex;

use tauri::ipc::Response;
use tauri::{AppHandle, Manager, Runtime, State};

use crate::{tell, MAIN_WINDOW};

/// A KMZ full of pictures is large. Beyond this it is another kind of file, picked by mistake, and
/// the page would run out of memory.
const LARGEST: u64 = 512 * 1024 * 1024;

#[derive(Default)]
pub struct OpenedFiles(Mutex<VecDeque<PathBuf>>);

/// Keep these files for the page, and let it know. It also asks when it starts.
pub fn open<R: Runtime>(app: &AppHandle<R>, files: impl IntoIterator<Item = PathBuf>) {
    app.state::<OpenedFiles>().0.lock().unwrap().extend(files);
    if let Some(window) = app.get_webview_window(MAIN_WINDOW) {
        // viewer-react/src/native/desktopShell.ts listens for this.
        let _ = window.eval("window.dispatchEvent(new Event('atlas-file-opened'))");
    }
}

/// The files named in the arguments of a start of the app from `folder`. The first argument is
/// the app itself.
pub fn named_in<A: AsRef<Path>>(args: impl IntoIterator<Item = A>, folder: &Path) -> Vec<PathBuf> {
    args.into_iter().skip(1).map(|arg| folder.join(arg)).filter(|file| file.is_file()).collect()
}

/// File > Open. It offers what the page's own file picker does, and doesn't wait for the answer:
/// see `tell`.
#[cfg(target_os = "macos")]
pub fn choose<R: Runtime>(app: &AppHandle<R>) {
    use block2::RcBlock;
    use objc2::MainThreadMarker;
    use objc2_app_kit::{NSModalResponseOK, NSOpenPanel};
    use objc2_foundation::{NSArray, NSString};

    let types = ["kml", "kmz", "gpx", "geojson", "json"].map(NSString::from_str);
    let main_thread = MainThreadMarker::new().expect("menus work on the main thread");
    let panel = NSOpenPanel::openPanel(main_thread);
    panel.setAllowsMultipleSelection(true);
    // What replaces it needs one more crate.
    #[allow(deprecated)]
    panel.setAllowedFileTypes(Some(&NSArray::from_retained_slice(&types)));

    let (app, answered) = (app.clone(), panel.clone());
    panel.beginWithCompletionHandler(&RcBlock::new(move |answer| {
        if answer == NSModalResponseOK {
            open(&app, answered.URLs().iter().filter_map(|url| url.to_file_path()));
        }
    }));
}

/// The next file, or an empty answer when the page has them all.
#[tauri::command(async)]
pub fn take_opened_file<R: Runtime>(app: AppHandle<R>, files: State<'_, OpenedFiles>) -> Response {
    loop {
        // On its own line, so that the lock doesn't last as long as the reading.
        let next = files.0.lock().unwrap().pop_front();
        let Some(file) = next else {
            return Response::new(Vec::new());
        };
        match with_name(&file) {
            Ok(contents) => return Response::new(contents),
            Err(error) => tell(
                &app,
                "Atlas couldn't open that file.",
                if error.kind() == io::ErrorKind::FileTooLarge {
                    "It is larger than 512 MB. Choose a smaller one."
                } else {
                    "Check that it is still there, then open it again."
                },
            ),
        }
    }
}

/// A file's name, a line break, and what is in it.
fn with_name(path: &Path) -> io::Result<Vec<u8>> {
    let mut file = File::open(path)?;
    if file.metadata()?.len() > LARGEST {
        return Err(io::ErrorKind::FileTooLarge.into());
    }
    let name = path.file_name().unwrap_or_default().to_string_lossy().replace('\n', " ");
    let mut contents = format!("{name}\n").into_bytes();
    file.read_to_end(&mut contents)?;
    Ok(contents)
}

#[cfg(test)]
mod tests {
    use super::*;

    const HERE: &str = env!("CARGO_MANIFEST_DIR");

    #[test]
    fn only_files_that_exist_count_as_named() {
        let args = ["companion-atlas", "Cargo.toml", "--flag", "src", "no-such.kml"];
        assert_eq!(named_in(args, HERE.as_ref()), [Path::new(HERE).join("Cargo.toml")]);
    }

    #[test]
    fn a_full_path_ignores_the_folder() {
        let file = Path::new(HERE).join("Cargo.toml");
        assert_eq!(named_in([Path::new("companion-atlas"), &file], Path::new("/")), [file]);
    }

    #[test]
    fn a_file_goes_to_the_page_after_its_name() {
        let sent =
            String::from_utf8(with_name(&Path::new(HERE).join("Cargo.toml")).unwrap()).unwrap();
        assert!(sent.starts_with("Cargo.toml\n[package]\n"));
        assert!(with_name(&Path::new(HERE).join("no-such.kml")).is_err());
    }

    #[test]
    fn a_file_too_large_for_the_page_is_not_read() {
        let film = std::env::temp_dir().join(format!("companion-atlas-{}.mov", std::process::id()));
        // It says it is this long, and takes no space.
        File::create(&film).unwrap().set_len(LARGEST + 1).unwrap();
        let read = with_name(&film);
        std::fs::remove_file(&film).unwrap();
        assert_eq!(read.unwrap_err().kind(), io::ErrorKind::FileTooLarge);
    }
}
