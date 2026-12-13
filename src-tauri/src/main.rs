#![windows_subsystem = "windows"]
mod artwork;
mod catalog;
mod commands;
mod launch;
mod library;
mod net;
mod plans;
mod queue;
mod release;
mod silver;
mod storage;
#[cfg(test)]
mod tests;
mod transfer;

use anyhow::{anyhow, bail, ensure, Context, Result};
use library::Library;
use parking_lot::Mutex;
use serde_json::{json, Value as V};
use std::{
    collections::{HashMap, HashSet},
    fs,
    path::{Path, PathBuf},
    sync::{
        atomic::{AtomicBool, Ordering},
        Arc,
    },
    time::Duration,
};
use tauri::{
    menu::{Menu, MenuItem},
    tray::{MouseButton, MouseButtonState, TrayIconBuilder, TrayIconEvent},
    Manager,
};
type App = tauri::AppHandle;
type Shared = Arc<Mutex<Library>>;
type Stop = Arc<AtomicBool>;
const VERSION: &str = env!("CARGO_PKG_VERSION");
fn hex(data: impl AsRef<[u8]>) -> String {
    use std::fmt::Write;
    let mut out = String::with_capacity(data.as_ref().len() * 2);
    for b in data.as_ref() {
        write!(out, "{b:02x}").unwrap();
    }
    out
}
fn s(v: &V) -> &str {
    v.as_str().unwrap_or_default()
}
fn path(v: &V) -> &Path {
    Path::new(s(v))
}
fn array(v: &V) -> &[V] {
    v.as_array().map_or(&[], Vec::as_slice)
}
fn yes(v: &V) -> bool {
    v.as_bool().unwrap_or(false)
}
fn now() -> u64 {
    std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .unwrap_or_default()
        .as_millis() as u64
}
fn wide(v: impl AsRef<std::ffi::OsStr>) -> Vec<u16> {
    use std::os::windows::ffi::OsStrExt;
    v.as_ref().encode_wide().chain([0]).collect()
}
fn running(stop: &Stop) -> Result<()> {
    ensure!(!stop.load(Ordering::Acquire), "任务已停止");
    Ok(())
}

fn show_window(app: &App) {
    if let Some(w) = app.get_webview_window("main") {
        let _ = w.unminimize();
        let _ = w.show();
        let _ = w.set_focus();
        if let Some(icon) = app.tray_by_id("luna") {
            let _ = icon.set_visible(false);
        }
    }
}
fn hide_window(app: &App) -> Result<()> {
    let w = app.get_webview_window("main").context("窗口不可用")?;
    let en = app.state::<Shared>().lock().data["lang"] == "en";
    if app.tray_by_id("luna").is_none() {
        let show = MenuItem::with_id(
            app,
            "show",
            if en { "Open LunaPort" } else { "打开月港" },
            true,
            None::<&str>,
        )?;
        let quit = MenuItem::with_id(
            app,
            "quit",
            if en { "Quit" } else { "退出月港" },
            true,
            None::<&str>,
        )?;
        let menu = Menu::with_items(app, &[&show, &quit])?;
        TrayIconBuilder::with_id("luna")
            .icon(app.default_window_icon().context("托盘图标不可用")?.clone())
            .tooltip(format!("LunaPort v{VERSION}"))
            .menu(&menu)
            .show_menu_on_left_click(false)
            .on_menu_event(|app, e| match e.id.as_ref() {
                "show" => show_window(app),
                "quit" => app.exit(0),
                _ => (),
            })
            .on_tray_icon_event(|tray, e| {
                if matches!(
                    e,
                    TrayIconEvent::Click {
                        button: MouseButton::Left,
                        button_state: MouseButtonState::Up,
                        ..
                    }
                ) {
                    show_window(tray.app_handle())
                }
            })
            .build(app)?;
    }
    app.tray_by_id("luna")
        .context("托盘不可用")?
        .set_visible(true)?;
    w.hide()?;
    Ok(())
}
#[tauri::command]
async fn call(app: App, db: tauri::State<'_, Shared>, action: String, arg: V) -> Result<V, String> {
    let db = db.inner().clone();
    tauri::async_runtime::spawn_blocking(move || -> Result<V> {
        let mut value = commands::dispatch(&app, &db, &action, arg)?;
        if value["rows"].is_array() {
            catalog::media(&app, &mut value)?;
        }
        Ok(value)
    })
    .await
    .map_err(|e| e.to_string())?
    .map_err(|e| e.to_string())
}
#[tauri::command]
fn ready(
    app: App,
    db: tauri::State<'_, Shared>,
    count: usize,
    version: String,
    rendered: bool,
    displayed: Option<usize>,
) {
    let db = db.lock();
    if db.test {
        let matches_library = if std::env::args_os().any(|a| a == "--scan-library") {
            let ids = db.ids();
            println!(
                "Scanned {}, visible {}",
                ids.len(),
                displayed.unwrap_or_default()
            );
            displayed == Some(ids.len()) && !ids.is_empty()
        } else {
            displayed.is_none() && db.ids().is_empty()
        };
        drop(db);
        app.exit(
            if count == catalog::GAMES.len()
                && count > 0
                && version == VERSION
                && rendered
                && matches_library
                && launch::ASSIST.starts_with(b"MZ")
                && release::UPDATER.starts_with(b"MZ")
            {
                0
            } else {
                3
            },
        );
    }
}
fn profile() -> Result<PathBuf> {
    let base = PathBuf::from(std::env::var_os("APPDATA").context("APPDATA unavailable")?);
    ensure!(base.is_absolute(), "AppData 路径无效");
    Ok(base.join("LunaPort"))
}
fn local_profile() -> Result<PathBuf> {
    let base = PathBuf::from(std::env::var_os("LOCALAPPDATA").context("LOCALAPPDATA unavailable")?);
    ensure!(base.is_absolute(), "LocalAppData 路径无效");
    Ok(base.join("LunaPort"))
}
fn boot(test: bool) -> Result<()> {
    let temp = if test {
        Some(tempfile::tempdir()?)
    } else {
        None
    };
    let home = if let Some(tmp) = &temp {
        tmp.path().join("LunaPort")
    } else {
        profile()?
    };
    let scan_test = test && std::env::args_os().any(|a| a == "--scan-library");
    if scan_test {
        fs::create_dir_all(&home)?;
        fs::copy(profile()?.join("library.json"), home.join("library.json"))?;
    }
    let mut db = Library::open(home, test)?;
    if scan_test {
        db.found = V::Null;
        db.data["auto"] = json!(false);
        db.data["launcherAuto"] = json!(false);
    } else if test {
        db.data["art"] = json!(std::env::args_os().any(|a| a == "--online-catalog"));
        // A local image with spaces and non-ASCII characters exercises both
        // asset scoping and WebView2 decoding without external network access.
        let file = db.home.join("月港 test.png");
        fs::write(&file, include_bytes!("../../site/avatar.png"))?;
        db.data["items"]["local-test"] = json!({"name":"LunaPort","iconPath":file,"bg":file});
    } else {
        db.found = V::Null;
    }
    let mut builder = tauri::Builder::default();
    if !test {
        builder = builder.plugin(tauri_plugin_single_instance::init(|app, _, _| {
            show_window(app)
        }));
    }
    let ctx = tauri::generate_context!();
    let webview = if let Some(tmp) = &temp {
        tmp.path().join("webview")
    } else {
        local_profile()?.join("WebView2")
    };
    builder
        .manage(Arc::new(Mutex::new(db)))
        .invoke_handler(tauri::generate_handler![call, ready])
        .on_window_event(|w, e| {
            if matches!(e, tauri::WindowEvent::Resized(_)) && w.is_minimized().unwrap_or(false) {
                let app = w.app_handle().clone();
                std::thread::spawn(move || {
                    let _ = hide_window(&app);
                });
            }
        })
        .setup(move |app| {
            let w = tauri::WebviewWindowBuilder::from_config(app, &app.config().app.windows[0])?
                .data_directory(webview)
                .on_navigation(|url| {
                    url.scheme() == "http" && url.host_str() == Some("tauri.localhost")
                })
                .on_new_window(|_, _| tauri::webview::NewWindowResponse::Deny)
                .build()?;
            if test {
                let handle = app.handle().clone();
                std::thread::spawn(move || {
                    std::thread::sleep(Duration::from_secs(if scan_test { 80 } else { 35 }));
                    handle.exit(2);
                });
            } else {
                w.show()?;
            }
            Ok(())
        })
        .run(ctx)?;
    Ok(())
}
fn main() {
    let test = std::env::args_os().any(|a| a == "--self-test");
    if let Err(e) = boot(test) {
        if !test {
            rfd::MessageDialog::new()
                .set_title("LunaPort")
                .set_description(format!("{e:#}"))
                .set_level(rfd::MessageLevel::Error)
                .show();
        }
        std::process::exit(1)
    }
}
