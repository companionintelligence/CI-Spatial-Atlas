//! The menu bar. macOS expects a full one. On Windows and Linux it is a Help menu: the window's
//! own controls and the page cover the rest.

use tauri::menu::{AboutMetadata, Menu, MenuItem, PredefinedMenuItem, Submenu, HELP_SUBMENU_ID};
use tauri::{AppHandle, Runtime};

const NAME: &str = "Companion Atlas";
const SUPPORT: &str = "https://ci.computer/support/companion-atlas";
const PRIVACY: &str = "https://ci.computer/privacy/companion-atlas";
#[cfg(not(feature = "store"))]
const RELEASES: &str = "https://github.com/companionintelligence/CI-Spatial-Atlas/releases";

/// The id of File > Open. Every other item of ours opens a page in the browser, and has the
/// page's address as its id.
#[cfg(target_os = "macos")]
pub const OPEN: &str = "open";

fn link<R: Runtime>(app: &AppHandle<R>, text: &str, url: &str) -> tauri::Result<MenuItem<R>> {
    MenuItem::with_id(app, url, text, true, None::<&str>)
}

/// What this app is, and where a newer one would be. The stores deliver updates themselves.
fn add_about<R: Runtime>(app: &AppHandle<R>, menu: &Submenu<R>) -> tauri::Result<()> {
    let about = AboutMetadata {
        name: Some(NAME.into()),
        version: Some(app.package_info().version.to_string()),
        copyright: app.config().bundle.copyright.clone(),
        ..Default::default()
    };
    menu.append(&PredefinedMenuItem::about(app, None, Some(about))?)?;
    #[cfg(not(feature = "store"))]
    menu.append(&link(app, "Check for Updates…", RELEASES)?)?;
    Ok(())
}

pub fn build<R: Runtime>(app: &AppHandle<R>) -> tauri::Result<Menu<R>> {
    let help = Submenu::with_id_and_items(
        app,
        HELP_SUBMENU_ID,
        "Help",
        true,
        &[&link(app, "Support", SUPPORT)?, &link(app, "Privacy Policy", PRIVACY)?],
    )?;

    #[cfg(not(target_os = "macos"))]
    {
        help.append(&PredefinedMenuItem::separator(app)?)?;
        add_about(app, &help)?;
        Menu::with_items(app, &[&help])
    }

    #[cfg(target_os = "macos")]
    {
        let line = || PredefinedMenuItem::separator(app);
        let atlas = Submenu::new(app, NAME, true)?;
        add_about(app, &atlas)?;
        atlas.append_items(&[
            &line()?,
            &PredefinedMenuItem::services(app, None)?,
            &line()?,
            &PredefinedMenuItem::hide(app, None)?,
            &PredefinedMenuItem::hide_others(app, None)?,
            &PredefinedMenuItem::show_all(app, None)?,
            &line()?,
            &PredefinedMenuItem::quit(app, None)?,
        ])?;
        let file = Submenu::with_items(
            app,
            "File",
            true,
            &[
                &MenuItem::with_id(app, OPEN, "Open…", true, Some("Cmd+O"))?,
                &line()?,
                &PredefinedMenuItem::close_window(app, None)?,
            ],
        )?;
        let edit = Submenu::with_items(
            app,
            "Edit",
            true,
            &[
                &PredefinedMenuItem::undo(app, None)?,
                &PredefinedMenuItem::redo(app, None)?,
                &line()?,
                &PredefinedMenuItem::cut(app, None)?,
                &PredefinedMenuItem::copy(app, None)?,
                &PredefinedMenuItem::paste(app, None)?,
                &PredefinedMenuItem::select_all(app, None)?,
            ],
        )?;
        let view =
            Submenu::with_items(app, "View", true, &[&PredefinedMenuItem::fullscreen(app, None)?])?;
        let window = Submenu::with_id_and_items(
            app,
            tauri::menu::WINDOW_SUBMENU_ID,
            "Window",
            true,
            &[
                &PredefinedMenuItem::minimize(app, None)?,
                &PredefinedMenuItem::maximize(app, None)?,
                &line()?,
                &PredefinedMenuItem::bring_all_to_front(app, None)?,
            ],
        )?;
        Menu::with_items(app, &[&atlas, &file, &edit, &view, &window, &help])
    }
}
