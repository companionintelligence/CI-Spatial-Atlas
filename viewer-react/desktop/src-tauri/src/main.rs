#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

//! The Companion Atlas desktop shell: one window that shows the bundled viewer.
//!
//! The viewer opens links in a new tab (`target="_blank"`): links in a story's text and the
//! map layers' attributions. A WebView has no tabs, and without a handler it drops those
//! clicks, so the main window sends them to the system browser instead. A link that would
//! take the window itself away from the app goes to the browser too. Only http(s), mailto
//! and tel links leave the app; anything else (file:, custom schemes) is ignored.
//!
//! Exports, opened files and the menu bar have a file each: `downloads.rs`, `opened_files.rs`
//! and `menu.rs`.

#[cfg(not(windows))]
mod downloads;
mod menu;
mod opened_files;

use tauri::webview::{
    NewWindowResponse, PermissionKind, PermissionResponse, WebviewWindowBuilder,
};
use tauri::{AppHandle, Manager, Runtime, Url};
use tauri_plugin_window_state::StateFlags;

/// The window in tauri.conf.json. It has `create: false`, so it is built here, where the
/// link handlers can be attached to it. It is built from that config entry, so the entry's
/// other settings still apply, `dragDropEnabled: false` among them.
const MAIN_WINDOW: &str = "main";

/// Links the system may open: in the browser, the mail client or the phone app.
fn is_external(url: &Url) -> bool {
    matches!(url.scheme(), "http" | "https" | "mailto" | "tel")
}

/// Pages of the app itself, and documents the page makes for itself.
fn is_app_page(url: &Url, dev_url: Option<&Url>) -> bool {
    match url.scheme() {
        // macOS and Linux serve the bundled viewer from tauri://localhost.
        "tauri" => true,
        // Windows serves it from http://tauri.localhost; `tauri dev` uses the Vite server.
        "http" | "https" => {
            url.host_str() == Some("tauri.localhost")
                || dev_url.is_some_and(|dev| dev.origin() == url.origin())
        }
        "about" | "blob" | "data" => true,
        _ => false,
    }
}

fn open_externally<R: Runtime>(app: &AppHandle<R>, url: &Url) {
    if is_external(url) && !hand_to_system(app, url) {
        eprintln!("Companion Atlas: could not open {url}");
    }
}

/// The opener plugin starts another program for this on macOS. The system's own call is sure to
/// work inside the Mac App Store's sandbox too.
#[cfg(target_os = "macos")]
fn hand_to_system<R: Runtime>(_app: &AppHandle<R>, url: &Url) -> bool {
    use objc2_app_kit::NSWorkspace;
    use objc2_foundation::{NSString, NSURL};

    NSURL::URLWithString(&NSString::from_str(url.as_str()))
        .is_some_and(|url| NSWorkspace::sharedWorkspace().openURL(&url))
}

#[cfg(not(target_os = "macos"))]
fn hand_to_system<R: Runtime>(app: &AppHandle<R>, url: &Url) -> bool {
    use tauri_plugin_opener::OpenerExt;

    app.opener().open_url(url.as_str(), None::<&str>).is_ok()
}

/// Tell the person what went wrong outside the page, and what to do next.
///
/// On macOS an alert or a panel must not wait for its answer here (`runModal`). The event loop is
/// locked while it runs this code, so a file opened from the Finder meanwhile would freeze the app.
#[cfg(target_os = "macos")]
fn tell<R: Runtime>(app: &AppHandle<R>, what: &'static str, next: &'static str) {
    use objc2::MainThreadMarker;
    use objc2_app_kit::{NSAlert, NSWindow};
    use objc2_foundation::NSString;

    let Some(window) = app.get_webview_window(MAIN_WINDOW) else { return };
    let _ = app.run_on_main_thread(move || {
        let Ok(window) = window.ns_window() else { return };
        // SAFETY: it is the NSWindow of a window that is open, and only this thread closes it.
        let window = unsafe { &*window.cast::<NSWindow>() };
        let alert = NSAlert::new(MainThreadMarker::new().expect("this is the main thread"));
        alert.setMessageText(&NSString::from_str(what));
        alert.setInformativeText(&NSString::from_str(next));
        alert.beginSheetModalForWindow_completionHandler(window, None);
    });
}

/// `alert()` does nothing in the web view on macOS, but it works here.
#[cfg(not(target_os = "macos"))]
fn tell<R: Runtime>(app: &AppHandle<R>, what: &'static str, next: &'static str) {
    if let Some(window) = app.get_webview_window(MAIN_WINDOW) {
        let _ = window.eval(format!("alert(\"{what}\\n\\n{next}\")"));
    }
}

fn main() {
    let builder = tauri::Builder::default();

    // First, so that a second copy stops before it does anything else. Two copies would write
    // over each other's scrapbook. macOS never starts a second one by itself.
    #[cfg(not(target_os = "macos"))]
    let builder = builder.plugin(tauri_plugin_single_instance::init(|app, args, folder| {
        if let Some(window) = app.get_webview_window(MAIN_WINDOW) {
            let _ = window.unminimize();
            let _ = window.set_focus();
        }
        opened_files::open(app, opened_files::named_in(args, folder.as_ref()));
    }));

    // The Rust handlers below open every off-app link. The plugin's own click script would
    // instead send target="_blank" links to the page-facing `open_url` command, which this
    // app doesn't grant, so those links would do nothing.
    #[cfg(not(target_os = "macos"))]
    let builder =
        builder.plugin(tauri_plugin_opener::Builder::new().open_js_links_on_click(false).build());

    // Reopen where the window was left.
    let kept =
        StateFlags::SIZE | StateFlags::POSITION | StateFlags::MAXIMIZED | StateFlags::FULLSCREEN;

    builder
        .plugin(tauri_plugin_window_state::Builder::new().with_state_flags(kept).build())
        .manage(opened_files::OpenedFiles::default())
        .invoke_handler(tauri::generate_handler![opened_files::take_opened_file])
        .menu(menu::build)
        .on_menu_event(|app, event| match event.id().as_ref() {
            #[cfg(target_os = "macos")]
            menu::OPEN => opened_files::choose(app),
            link => {
                if let Ok(url) = link.parse() {
                    open_externally(app, &url);
                }
            }
        })
        .setup(|app| {
            let config = app
                .config()
                .app
                .windows
                .iter()
                .find(|window| window.label == MAIN_WINDOW)
                .cloned()
                .ok_or("tauri.conf.json has no window labelled \"main\"")?;
            let dev_url = if cfg!(debug_assertions) {
                app.config().build.dev_url.clone()
            } else {
                None
            };
            let new_window_dev_url = dev_url.clone();

            let new_window_app = app.handle().clone();
            let navigation_app = app.handle().clone();
            let window = WebviewWindowBuilder::from_config(app.handle(), &config)?
                // `target="_blank"` and `window.open`: never a second WebView window.
                .on_new_window(move |url, _features| {
                    if is_app_page(&url, new_window_dev_url.as_ref()) {
                        // A link to another page of the app opens in this window.
                        if let Some(window) = new_window_app.get_webview_window(MAIN_WINDOW) {
                            let _ = window.navigate(url);
                        }
                    } else {
                        open_externally(&new_window_app, &url);
                    }
                    NewWindowResponse::Deny
                })
                // A plain link to another site would replace the app, with no way back.
                .on_navigation(move |url| {
                    if is_app_page(url, dev_url.as_ref()) {
                        return true;
                    }
                    open_externally(&navigation_app, url);
                    false
                })
                // Windows refuses notifications without asking anybody, unless the app answers.
                // The page wants them only when somebody turns on "Nearby memory alerts".
                .on_permission_request(|_, kind| match kind {
                    PermissionKind::Notifications => PermissionResponse::Allow,
                    _ => PermissionResponse::Default,
                });
            #[cfg(not(windows))]
            let window = window.on_download(downloads::handler());
            window.build()?;

            let folder = std::env::current_dir().unwrap_or_default();
            opened_files::open(app.handle(), opened_files::named_in(std::env::args_os(), &folder));
            Ok(())
        })
        .build(tauri::generate_context!())
        .expect("error while starting Companion Atlas")
        .run(|app, event| {
            // Every other system names the files in the arguments.
            #[cfg(target_os = "macos")]
            if let tauri::RunEvent::Opened { urls } = event {
                opened_files::open(app, urls.iter().filter_map(|url| url.to_file_path().ok()));
            }
            #[cfg(not(target_os = "macos"))]
            let _ = (app, event);
        });
}

#[cfg(test)]
mod tests {
    use super::*;

    fn url(s: &str) -> Url {
        s.parse().unwrap()
    }

    #[test]
    fn the_bundled_viewer_stays_in_the_window() {
        assert!(is_app_page(&url("tauri://localhost/index.html"), None));
        assert!(is_app_page(&url("http://tauri.localhost/?story=/stories/a.json"), None));
        assert!(is_app_page(&url("https://tauri.localhost/"), None));
        assert!(is_app_page(&url("about:blank"), None));
    }

    #[test]
    fn other_sites_leave_the_window() {
        assert!(!is_app_page(&url("https://atlas.ci.computer/"), None));
        assert!(!is_app_page(&url("http://tauri.localhost.example.com/"), None));
        assert!(!is_app_page(&url("http://127.0.0.1:4174/"), None));
        assert!(is_app_page(&url("http://127.0.0.1:4174/"), Some(&url("http://127.0.0.1:4174"))));
    }

    #[test]
    fn only_web_mail_and_phone_links_reach_the_system() {
        assert!(is_external(&url("https://www.esri.com/")));
        assert!(is_external(&url("http://example.org/")));
        assert!(is_external(&url("mailto:someone@example.org")));
        assert!(is_external(&url("tel:+15555550100")));
        assert!(!is_external(&url("file:///etc/passwd")));
        assert!(!is_external(&url("javascript:alert(1)")));
        assert!(!is_external(&url("ms-settings:privacy")));
    }
}
