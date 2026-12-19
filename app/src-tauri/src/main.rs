// Prevents an additional console window on Windows in release builds
#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

mod arduino;
mod bootloader;
mod simulate;

use std::collections::BTreeMap;
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::OnceLock;

use mll_core::catalog::{FilledMacro, LANGUAGES};
use mll_core::codegen::{self, Diagnostic, GenOptions};
use mll_core::model::{Platform, Protocol};
use mll_core::{leds, modules};
use mll_core::{pgf, proggen_json, Catalog, Layout};
use serde::Serialize;
use tauri::menu::{Menu, MenuItem, PredefinedMenuItem, Submenu};
use tauri::{AppHandle, Emitter, Manager, Runtime, Theme, WebviewUrl, WebviewWindowBuilder, WindowEvent};
use tauri_plugin_dialog::DialogExt;

fn catalog() -> &'static Catalog {
    static CATALOG: OnceLock<Catalog> = OnceLock::new();
    CATALOG.get_or_init(Catalog::bundled)
}

fn is_pgf(path: &Path) -> bool {
    path.extension().is_some_and(|e| e.eq_ignore_ascii_case("MLL_pgf"))
}

#[derive(Serialize)]
struct Opened {
    layout: Layout,
    /// Path to save to; None for imported files, which must be saved as JSON first
    path: Option<String>,
    imported: bool,
}

#[tauri::command]
fn get_catalog() -> &'static Catalog {
    catalog()
}

/// The module library (data/modules) with its drawings, for the chain view (issue #18).
#[derive(Serialize)]
struct ModuleLibrary {
    library: &'static modules::Library,
    svgs: BTreeMap<&'static str, &'static str>,
    /// The shared parts the drawings use (data/modules/parts.svg, discussion #37).
    parts: &'static str,
}

#[tauri::command]
fn get_modules() -> ModuleLibrary {
    static LIBRARY: OnceLock<modules::Library> = OnceLock::new();
    let library = LIBRARY.get_or_init(modules::Library::bundled);
    let svgs = modules::bundled_svg_files().filter_map(|f| modules::bundled_svg(f).map(|s| (f, s))).collect();
    ModuleLibrary { library, svgs, parts: modules::bundled_parts() }
}

#[tauri::command]
fn new_layout(name: String, protocol: Protocol, platform: Platform) -> Layout {
    Layout::new(&name, protocol, platform)
}

fn read_layout(path: &Path) -> Result<Opened, String> {
    let bytes = std::fs::read(path).map_err(|e| format!("{}: {e}", path.display()))?;
    let name = path.file_stem().map(|s| s.to_string_lossy().to_string()).unwrap_or_default();
    if is_pgf(path) {
        let layout = pgf::import(&bytes, &name).map_err(|e| e.to_string())?;
        Ok(Opened { layout, path: None, imported: true })
    } else {
        let text = String::from_utf8(bytes).map_err(|_| "the file is not valid UTF-8".to_string())?;
        // A layout of the Python Program Generator opens as an import, like a .MLL_pgf (#45):
        // saving asks for a new file, so the original stays as it is.
        if proggen_json::is_proggen_json(&text) {
            let layout = proggen_json::import(&text, &name).map_err(|e| e.to_string())?;
            return Ok(Opened { layout, path: None, imported: true });
        }
        let layout = Layout::from_json(&text).map_err(|e| e.to_string())?;
        Ok(Opened { layout, path: Some(path.display().to_string()), imported: false })
    }
}

/// Show the open dialog and load the chosen layout (.json or .MLL_pgf).
#[tauri::command]
async fn open_layout(app: AppHandle, import: bool) -> Result<Option<Opened>, String> {
    let dialog = app.dialog().file();
    let dialog = if import {
        dialog.add_filter("Program Generator file", &["MLL_pgf"])
    } else {
        dialog.add_filter("MobaLedLib Studio layout", &["json"])
    };
    let Some(file) = dialog.blocking_pick_file() else { return Ok(None) };
    let path = file.into_path().map_err(|e| e.to_string())?;
    read_layout(&path).map(Some)
}

#[tauri::command]
fn open_layout_path(path: String) -> Result<Opened, String> {
    read_layout(Path::new(&path))
}

include!(concat!(env!("OUT_DIR"), "/examples.rs"));

/// The names of the example layouts built into the app.
#[tauri::command]
fn list_examples() -> Vec<&'static str> {
    EXAMPLES.iter().map(|(name, _)| *name).collect()
}

/// Open an example layout. It has no path, so saving asks for a new file and the example stays as it is.
#[tauri::command]
fn open_example(index: usize) -> Result<Opened, String> {
    let (_, text) = EXAMPLES.get(index).ok_or("no such example")?;
    let layout = Layout::from_json(text).map_err(|e| e.to_string())?;
    Ok(Opened { layout, path: None, imported: false })
}

/// How the window starts, from the command line ("Open with", and for documentation
/// screenshots): a layout or .MLL_pgf file to open, `--row N` to select row N (from 1) and
/// `--view gallery|header|upload|settings|simulate` to open that view.
#[derive(Serialize)]
struct StartupOptions {
    file: Option<String>,
    row: Option<usize>,
    view: Option<String>,
}

#[tauri::command]
fn startup_options() -> StartupOptions {
    let args: Vec<String> = std::env::args().skip(1).collect();
    let value = |name: &str| args.iter().position(|a| a == name).and_then(|i| args.get(i + 1)).cloned();
    StartupOptions {
        // made absolute, so the recent list keeps a path that works from any folder
        file: args
            .iter()
            .find(|a| !a.starts_with('-') && (is_pgf(Path::new(a)) || a.ends_with(".json")))
            .map(|a| std::path::absolute(a).map(|p| p.to_string_lossy().into_owned()).unwrap_or_else(|_| a.clone())),
        row: value("--row").and_then(|v| v.parse().ok()),
        view: value("--view"),
    }
}

fn pick_save(app: &AppHandle, name: &str, label: &str, ext: &str) -> Result<Option<PathBuf>, String> {
    let file =
        app.dialog().file().add_filter(label, &[ext]).set_file_name(format!("{name}.{ext}")).blocking_save_file();
    match file {
        None => Ok(None),
        Some(f) => f.into_path().map(Some).map_err(|e| e.to_string()),
    }
}

/// Save as JSON. Without a path (or with `save_as`) the save dialog is shown.
/// Returns the path that was written, None if the dialog was cancelled.
#[tauri::command]
async fn save_layout(app: AppHandle, layout: Layout, path: Option<String>) -> Result<Option<String>, String> {
    let path = match path {
        Some(p) => PathBuf::from(p),
        None => match pick_save(&app, &layout.name, "MobaLedLib Studio layout", "json")? {
            Some(p) => p,
            None => return Ok(None),
        },
    };
    std::fs::write(&path, layout.to_json() + "\n").map_err(|e| format!("{}: {e}", path.display()))?;
    Ok(Some(path.display().to_string()))
}

#[tauri::command]
async fn export_pgf(app: AppHandle, layout: Layout) -> Result<Option<String>, String> {
    let Some(path) = pick_save(&app, &layout.name, "Program Generator file", "MLL_pgf")? else { return Ok(None) };
    std::fs::write(&path, pgf::export(&layout)).map_err(|e| format!("{}: {e}", path.display()))?;
    Ok(Some(path.display().to_string()))
}

#[derive(Serialize)]
struct Analysis {
    /// Start LED of each row (None = inactive)
    led_numbers: Vec<Option<i64>>,
    leds_per_channel: Vec<i64>,
    /// First LED of each channel in the simulator's `leds[]` (the header's channel offsets)
    channel_start: Vec<i64>,
    total_leds: i64,
    /// Problems found by a trial generation of the header
    errors: Vec<Diagnostic>,
    warnings: Vec<Diagnostic>,
    input_channels: i64,
}

/// `lang`: the language of the messages, as a code of [`mll_core::catalog::LANGUAGES`] (default English).
fn gen_options(lang: Option<&str>) -> GenOptions {
    GenOptions { lib_version: catalog().lib_version.clone(), language: language(lang), ..GenOptions::default() }
}

/// Excel's language number of a code of [`LANGUAGES`] (default English).
fn language(lang: Option<&str>) -> usize {
    lang.and_then(|l| LANGUAGES.iter().position(|&c| c == l)).unwrap_or(mll_core::lang::ENGLISH)
}

/// The texts of the user interface that the Excel tool shows too, in language `lang`.
#[tauri::command]
fn ui_texts(lang: Option<String>) -> BTreeMap<&'static str, String> {
    mll_core::ui_text::texts(catalog(), language(lang.as_deref()))
}

/// LED numbers and validation for one sheet. Called after every edit.
#[tauri::command]
fn analyze(layout: Layout, sheet: usize, lang: Option<String>) -> Result<Analysis, String> {
    let sh = layout.sheets.get(sheet).ok_or("sheet not found")?;
    let numbers = leds::compute(sh);
    let (errors, warnings, input_channels) =
        match codegen::generate(&layout, sheet, catalog(), &gen_options(lang.as_deref())) {
            Ok(g) => (Vec::new(), g.warnings, g.input_channels),
            Err(e) => (e.errors, Vec::new(), 0),
        };
    Ok(Analysis {
        total_leds: numbers.total(),
        led_numbers: numbers.rows,
        leds_per_channel: numbers.per_channel.to_vec(),
        channel_start: codegen::channel_layout(&numbers.per_channel).1.to_vec(),
        errors,
        warnings,
        input_channels,
    })
}

#[tauri::command]
fn generate_header(layout: Layout, sheet: usize, lang: Option<String>) -> Result<String, Vec<Diagnostic>> {
    codegen::generate(&layout, sheet, catalog(), &gen_options(lang.as_deref())).map(|g| g.header).map_err(|e| e.errors)
}

#[tauri::command]
fn fill_macro(name: String, values: BTreeMap<String, String>, extra: Vec<String>) -> Result<FilledMacro, String> {
    let def = catalog().macros.iter().find(|m| m.name == name).ok_or_else(|| format!("unknown macro '{name}'"))?;
    catalog().fill(def, &values, &extra).map_err(|e| e.to_string())
}

#[tauri::command]
async fn arduino_status() -> arduino::Status {
    // arduino-cli calls block: keep them off the async runtime
    tauri::async_runtime::spawn_blocking(arduino::status).await.unwrap_or(arduino::Status {
        cli: None,
        version: String::new(),
        sketch: None,
    })
}

#[tauri::command]
async fn list_ports() -> Result<Vec<arduino::Port>, String> {
    tauri::async_runtime::spawn_blocking(arduino::ports).await.map_err(|e| e.to_string())?
}

/// Generate the header, compile and (with a port) upload. Progress arrives as "build-log" events.
#[tauri::command]
async fn build_and_upload(
    app: AppHandle,
    layout: Layout,
    sheet: usize,
    port: Option<String>,
    lang: Option<String>,
) -> Result<(), String> {
    let header =
        codegen::generate(&layout, sheet, catalog(), &gen_options(lang.as_deref())).map_err(|e| e.to_string())?.header;
    let fqbn = layout.board.fqbn.clone();
    tauri::async_runtime::spawn_blocking(move || arduino::build(&app, &header, &fqbn, port.as_deref()))
        .await
        .map_err(|e| e.to_string())?
}

/// Start the simulator for a sheet. The LEDs arrive as "sim-leds" events.
#[tauri::command]
async fn sim_start(
    app: AppHandle,
    layout: Layout,
    sheet: usize,
    lang: Option<String>,
) -> Result<simulate::Started, String> {
    let g = codegen::generate(&layout, sheet, catalog(), &gen_options(lang.as_deref())).map_err(|e| e.to_string())?;
    tauri::async_runtime::spawn_blocking(move || simulate::start(&app, &g.header, &g.row_inputs))
        .await
        .map_err(|e| e.to_string())?
}

#[tauri::command]
fn sim_set_input(channel: u8, on: bool) {
    simulate::set_input(channel, on);
}

#[tauri::command]
fn sim_stop() {
    simulate::stop();
}

/// Set by the frontend; while true, closing the window asks the frontend first.
static DIRTY: AtomicBool = AtomicBool::new(false);

#[tauri::command]
fn set_dirty(dirty: bool) {
    DIRTY.store(dirty, Ordering::Relaxed);
}

/// Close the window after the frontend has dealt with unsaved changes.
#[tauri::command]
fn close_window(window: tauri::Window) -> Result<(), String> {
    DIRTY.store(false, Ordering::Relaxed);
    window.destroy().map_err(|e| e.to_string())
}

/// The native menu bar. Custom items are sent to the frontend as "menu" events with the item id.
fn build_menu<R: Runtime>(app: &AppHandle<R>) -> tauri::Result<Menu<R>> {
    let item = |id: &str, text: &str, accel: Option<&str>| MenuItem::with_id(app, id, text, true, accel);
    let sep = || PredefinedMenuItem::separator(app);
    let quit = MenuItem::with_id(
        app,
        "quit",
        if cfg!(target_os = "macos") { "Quit MobaLedLib Studio" } else { "Exit" },
        true,
        Some("CmdOrCtrl+Q"),
    )?;

    let file = Submenu::with_items(
        app,
        "File",
        true,
        &[
            &item("new", "New Layout", Some("CmdOrCtrl+N"))?,
            &item("open", "Open…", Some("CmdOrCtrl+O"))?,
            // Filled by the frontend with set_recent_menu (#39)
            &Submenu::with_id(app, RECENT_MENU, "Open Recent", false)?,
            &examples_menu(app)?,
            &sep()?,
            &item("save", "Save", Some("CmdOrCtrl+S"))?,
            &item("saveas", "Save As…", Some("CmdOrCtrl+Shift+S"))?,
            &sep()?,
            &item("import", "Import .MLL_pgf…", Some("CmdOrCtrl+I"))?,
            &item("export", "Export as .MLL_pgf…", Some("CmdOrCtrl+E"))?,
            &sep()?,
            &item("settings", "Layout Settings…", Some("CmdOrCtrl+,"))?,
        ],
    )?;
    if !cfg!(target_os = "macos") {
        file.append_items(&[&sep()?, &quit])?;
    }
    let edit = Submenu::with_items(
        app,
        "Edit",
        true,
        &[
            // our own items: they undo changes to the layout too, not only typing (#94)
            &item("undo", "Undo", Some("CmdOrCtrl+Z"))?,
            &item("redo", "Redo", Some("CmdOrCtrl+Shift+Z"))?,
            &sep()?,
            &PredefinedMenuItem::cut(app, None)?,
            &PredefinedMenuItem::copy(app, None)?,
            &PredefinedMenuItem::paste(app, None)?,
            &PredefinedMenuItem::select_all(app, None)?,
        ],
    )?;
    let effect = Submenu::with_items(
        app,
        "Effect",
        true,
        &[
            &item("add", "Add Effect…", Some("CmdOrCtrl+Shift+N"))?,
            &item("change", "Change Effect…", None)?,
            &item("dup", "Duplicate", Some("CmdOrCtrl+D"))?,
            &item("comment", "Add Comment", None)?,
            &sep()?,
            &item("up", "Move Up", Some("Alt+Up"))?,
            &item("down", "Move Down", Some("Alt+Down"))?,
            &sep()?,
            &item("del", "Delete Effect", None)?,
        ],
    )?;
    let sketch = Submenu::with_items(
        app,
        "Arduino",
        true,
        &[
            &item("header", "Show Generated Code", Some("CmdOrCtrl+Shift+H"))?,
            &item("upload", "Upload…", Some("CmdOrCtrl+U"))?,
            &item("simulate", "Simulate…", None)?,
        ],
    )?;
    let window = Submenu::with_items(
        app,
        "Window",
        true,
        &[
            &PredefinedMenuItem::minimize(app, None)?,
            &PredefinedMenuItem::maximize(app, None)?,
            &PredefinedMenuItem::fullscreen(app, None)?,
            &sep()?,
            &PredefinedMenuItem::close_window(app, None)?,
        ],
    )?;

    let about = item("about", "About MobaLedLib Studio", None)?;
    if cfg!(target_os = "macos") {
        let app_menu = Submenu::with_items(
            app,
            "MobaLedLib Studio",
            true,
            &[
                &about,
                &sep()?,
                &PredefinedMenuItem::services(app, None)?,
                &sep()?,
                &PredefinedMenuItem::hide(app, None)?,
                &PredefinedMenuItem::hide_others(app, None)?,
                &PredefinedMenuItem::show_all(app, None)?,
                &sep()?,
                &quit,
            ],
        )?;
        Menu::with_items(app, &[&app_menu, &file, &edit, &effect, &sketch, &window])
    } else {
        let help = Submenu::with_items(app, "Help", true, &[&about])?;
        Menu::with_items(app, &[&file, &edit, &effect, &sketch, &window, &help])
    }
}

#[derive(Serialize)]
struct AboutInfo {
    version: &'static str,
    lib_version: String,
}

#[tauri::command]
fn about_info() -> AboutInfo {
    AboutInfo { version: env!("CARGO_PKG_VERSION"), lib_version: catalog().lib_version.clone() }
}

/// Our own about window (about.html): the native about panels can't show links.
fn show_about<R: Runtime>(app: &AppHandle<R>) -> tauri::Result<()> {
    if let Some(w) = app.get_webview_window("about") {
        return w.set_focus();
    }
    WebviewWindowBuilder::new(app, "about", WebviewUrl::App("about.html".into()))
        .title("About MobaLedLib Studio")
        .inner_size(340.0, 400.0)
        .resizable(false)
        .minimizable(false)
        .maximizable(false)
        .center()
        .theme(Some(Theme::Dark))
        .background_color(tauri::window::Color(0x0E, 0x10, 0x14, 0xFF))
        .build()?;
    Ok(())
}

/// Id of the File › Open Recent submenu; its items are "recent:<index in the frontend's list>".
const RECENT_MENU: &str = "recent-menu";

/// Fill File › Open Recent with the recently opened layouts (#39). The list itself is kept by
/// the frontend; choosing an item sends "recent:<index>" as a menu event.
#[tauri::command]
fn set_recent_menu<R: Runtime>(app: AppHandle<R>, names: Vec<String>) -> Result<(), String> {
    let Some(menu) = app.menu() else { return Ok(()) };
    let Some(sub) = find_submenu(&menu.items().map_err(|e| e.to_string())?, RECENT_MENU) else {
        return Ok(());
    };
    for item in sub.items().map_err(|e| e.to_string())? {
        sub.remove(&item).map_err(|e| e.to_string())?;
    }
    for (i, name) in names.iter().enumerate() {
        let item =
            MenuItem::with_id(&app, format!("recent:{i}"), name, true, None::<&str>).map_err(|e| e.to_string())?;
        sub.append(&item).map_err(|e| e.to_string())?;
    }
    sub.set_enabled(!names.is_empty()).map_err(|e| e.to_string())
}

/// File › Open Example: the layouts of `examples/`; the items are "example:<index>".
fn examples_menu<R: Runtime>(app: &AppHandle<R>) -> tauri::Result<Submenu<R>> {
    let sub = Submenu::new(app, "Open Example", !EXAMPLES.is_empty())?;
    for (i, (name, _)) in EXAMPLES.iter().enumerate() {
        sub.append(&MenuItem::with_id(app, format!("example:{i}"), *name, true, None::<&str>)?)?;
    }
    Ok(sub)
}

fn find_submenu<R: Runtime>(items: &[tauri::menu::MenuItemKind<R>], id: &str) -> Option<Submenu<R>> {
    for item in items {
        if let tauri::menu::MenuItemKind::Submenu(sub) = item {
            if sub.id().as_ref() == id {
                return Some(sub.clone());
            }
            if let Some(found) = sub.items().ok().and_then(|inner| find_submenu(&inner, id)) {
                return Some(found);
            }
        }
    }
    None
}

/// Right-click menu of an effect row. Its items use the ids of the Effect menu with a "ctx-" prefix.
#[tauri::command]
fn effect_menu<R: Runtime>(
    app: AppHandle<R>,
    window: tauri::Window<R>,
    index: usize,
    count: usize,
    multi: Option<bool>,
) -> Result<(), String> {
    // With more than one effect selected (#56) the menu acts on the whole selection; Change Effect… works on one only
    let multi = multi.unwrap_or(false);
    let menu = (|| {
        let item = |id: &str, text: &str, enabled: bool| MenuItem::with_id(&app, id, text, enabled, None::<&str>);
        let sep = || PredefinedMenuItem::separator(&app);
        Menu::with_items(
            &app,
            &[
                // Adds below this row, like Add Effect… with the row selected (#57)
                &item("ctx-add", "Add Effect…", true)?,
                // Adds a comment line above this row (#58)
                &item("ctx-comment", "Add Comment", true)?,
                &sep()?,
                &item("ctx-change", "Change Effect…", !multi)?,
                &item("ctx-dup", "Duplicate", true)?,
                &sep()?,
                &item("ctx-up", "Move Up", index > 0)?,
                &item("ctx-down", "Move Down", index + 1 < count)?,
                &sep()?,
                &item("ctx-del", if multi { "Delete Effects…" } else { "Delete Effect" }, true)?,
            ],
        )
    })()
    .map_err(|e| e.to_string())?;
    window.popup_menu(&menu).map_err(|e| e.to_string())
}

/// Right-click menu of a sheet in the sidebar (#52). The last sheet can't be deleted.
#[tauri::command]
fn sheet_menu<R: Runtime>(app: AppHandle<R>, window: tauri::Window<R>, count: usize) -> Result<(), String> {
    let menu = (|| {
        Menu::with_items(
            &app,
            &[
                &MenuItem::with_id(&app, "ctx-settings", "Layout Settings…", true, None::<&str>)?,
                &PredefinedMenuItem::separator(&app)?,
                &MenuItem::with_id(&app, "ctx-del-sheet", "Delete Sheet…", count > 1, None::<&str>)?,
            ],
        )
    })()
    .map_err(|e| e.to_string())?;
    window.popup_menu(&menu).map_err(|e| e.to_string())
}

/// Right-click menu of a group in the sidebar: rename it, or take it off its effects (they stay).
#[tauri::command]
fn group_menu<R: Runtime>(app: AppHandle<R>, window: tauri::Window<R>) -> Result<(), String> {
    let menu = (|| {
        Menu::with_items(
            &app,
            &[
                &MenuItem::with_id(&app, "ctx-rename-group", "Rename Group…", true, None::<&str>)?,
                &MenuItem::with_id(&app, "ctx-ungroup", "Remove Group…", true, None::<&str>)?,
            ],
        )
    })()
    .map_err(|e| e.to_string())?;
    window.popup_menu(&menu).map_err(|e| e.to_string())
}

/// Close (or quit) unless there are unsaved changes; then the frontend asks and calls `close_window`.
fn request_close<R: Runtime>(app: &AppHandle<R>) -> bool {
    if DIRTY.load(Ordering::Relaxed) {
        let _ = app.emit("close-requested", ());
        false
    } else {
        true
    }
}

fn main() {
    tauri::Builder::default()
        .plugin(tauri_plugin_dialog::init())
        .plugin(tauri_plugin_opener::init())
        .menu(build_menu)
        .on_menu_event(|app, ev| {
            let id = ev.id().as_ref();
            let id = id.strip_prefix("ctx-").unwrap_or(id);
            if id == "quit" {
                if request_close(app) {
                    app.exit(0);
                }
            } else if id == "about" {
                let _ = show_about(app);
            } else {
                let _ = app.emit("menu", id);
            }
        })
        .on_window_event(|window, ev| {
            if window.label() != "main" {
                return;
            }
            match ev {
                WindowEvent::CloseRequested { api, .. } if !request_close(window.app_handle()) => api.prevent_close(),
                // Don't keep running with only the about window left
                WindowEvent::Destroyed => window.app_handle().exit(0),
                _ => {}
            }
        })
        .invoke_handler(tauri::generate_handler![
            get_catalog,
            get_modules,
            ui_texts,
            new_layout,
            open_layout,
            open_layout_path,
            startup_options,
            save_layout,
            export_pgf,
            analyze,
            generate_header,
            fill_macro,
            arduino_status,
            list_ports,
            build_and_upload,
            sim_start,
            sim_set_input,
            sim_stop,
            set_dirty,
            close_window,
            effect_menu,
            sheet_menu,
            group_menu,
            set_recent_menu,
            list_examples,
            open_example,
            about_info,
        ])
        .run(tauri::generate_context!())
        .expect("error while running MobaLedLib Studio");
}
