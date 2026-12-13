use crate::*;
use rfd::{FileDialog, MessageButtons, MessageDialog, MessageDialogResult, MessageLevel};
fn confirm(title: &str, body: &str) -> bool {
    MessageDialog::new()
        .set_level(MessageLevel::Warning)
        .set_title(title)
        .set_description(body)
        .set_buttons(MessageButtons::YesNo)
        .show()
        == MessageDialogResult::Yes
}
fn pick(kind: &str, title: &str) -> Option<PathBuf> {
    let exts: &[&str] = match kind {
        "bg" => &["png", "jpg", "jpeg", "webp", "webm", "mp4"],
        "iconPath" => &["png", "jpg", "jpeg", "webp", "ico"],
        "import" => &["json"],
        _ => &["exe"],
    };
    FileDialog::new()
        .set_title(title)
        .add_filter(exts.join(", "), exts)
        .pick_file()
}
fn locate(shared: &Shared, id: &str) -> Result<V> {
    let g = shared.lock().game(id)?;
    let expected = if id == "nikki" {
        "launcher.exe"
    } else if let Some(e) = g["entry"].as_str() {
        e
    } else {
        catalog::def(id)
            .and_then(|d| d["exe"].as_str())
            .and_then(|v| v.rsplit('/').next())
            .unwrap_or_default()
    };
    let region = match s(&g["region"]) {
        "cn" => " · 国服",
        "global" => " · 外服",
        _ => "",
    };
    let Some(file) = pick("exe", &format!("定位 {}{region} {expected}", s(&g["name"]))) else {
        return Ok(V::Null);
    };
    if !expected.is_empty()
        && !file
            .file_name()
            .is_some_and(|x| x.eq_ignore_ascii_case(expected))
        && !confirm(
            "定位游戏",
            &format!(
                "所选文件与预期的 {expected} 不同，仍要绑定？\n{}",
                file.display()
            ),
        )
    {
        return Ok(V::Null);
    }
    let mut db = shared.lock();
    ensure!(
        !yes(&db.game(id)?["ready"]),
        "游戏已安装，重新定位请在游戏设置中操作"
    );
    let mut data = g;
    data["exe"] = json!(file);
    if !yes(&data["official"]) {
        data["launcher"] = V::Null
    }
    db.save(&data)?;
    db.snapshot()
}
fn uninstall(shared: &Shared, id: &str) -> Result<V> {
    let mut db = shared.lock();
    let g = db.game(id)?;
    ensure!(
        !db.installing && !db.busy(id) && yes(&g["ready"]),
        "请检查游戏路径并先完成或取消下载"
    );
    if storage::managed(&db.home, &g).is_none() {
        launch::open("ms-settings:appsfeatures", "", None)?;
        return Ok(json!("system"));
    }
    let dir = storage::validate_removal(&db, &g)?;
    db.locked.insert(id.into());
    drop(db);
    let region = match s(&g["region"]) {
        "cn" => " · 国服",
        "global" => " · 外服",
        _ => "",
    };
    let message = format!(
        "卸载 {}{region}？请先退出游戏并备份存档。将以下专用目录整体移到回收站，包含全部版本和目录内的存档。保留游戏库条目和原安装。\n\n{}",
        s(&g["name"]), dir.display()
    );
    let ok = confirm("卸载游戏", &message);
    let mut db = shared.lock();
    db.locked.remove(id);
    if !ok {
        return Ok(V::Null);
    }
    ensure!(
        storage::validate_removal(&db, &db.game(id)?)? == dir,
        "目录已变化"
    );
    trash::delete(&dir).context("无法移入回收站")?;
    db.detach(id)?;
    Ok(json!(true))
}
fn start(shared: &Shared, app: &App, g: V, manual: bool) -> Result<V> {
    let id = s(&g["id"]);
    let mut db = shared.lock();
    ensure!(
        !db.installing && !db.busy(id) && db.locked.is_empty(),
        "请先完成游戏任务"
    );
    ensure!(db.game(id)?["exe"] == g["exe"], "游戏路径已改变");
    db.locked.insert(id.into());
    drop(db);
    let result = launch::start(&g, manual);
    let mut db = shared.lock();
    db.locked.remove(id);
    let result = result?;
    if !result.is_null() {
        return Ok(result);
    }
    let time = now();
    let mut times = catalog::usage(&db.data, id, time);
    times.push(time);
    db.edit(|d| d["activity"][id]["launches"] = json!(times))?;
    let hide = yes(&db.data["trayOnLaunch"]);
    drop(db);
    if hide {
        hide_window(app)?
    }
    Ok(catalog::activity(&times))
}
fn directory(shared: &Shared, a: &V) -> Result<V> {
    let k = s(&a["key"]);
    ensure!(matches!(k, "cacheDir" | "gamesDir"), "未知目录");
    let game = k == "gamesDir";
    let mut db = shared.lock();
    let value = if yes(&a["reset"]) {
        None
    } else {
        let current = db.directory(k);
        drop(db);
        let Some(dir) = FileDialog::new()
            .set_title(if game {
                "游戏安装目录"
            } else {
                "下载缓存目录"
            })
            .set_directory(current)
            .pick_folder()
        else {
            return Ok(V::Null);
        };
        ensure!(storage::local(&dir), "请选择本地磁盘");
        tempfile::NamedTempFile::new_in(&dir).context("目录不可写")?;
        db = shared.lock();
        Some(dir)
    };
    let other = db.directory(if game { "cacheDir" } else { "gamesDir" });
    let old = db.data[k].clone();
    db.data[k] = V::Null;
    let default = db.directory(k);
    db.data[k] = old;
    ensure!(
        !storage::same(value.as_deref().unwrap_or(&default), &other),
        "缓存和安装目录不能相同"
    );
    db.edit(|d| d[k] = json!(value))?;
    db.snapshot()
}
pub fn dispatch(app: &App, shared: &Shared, op: &str, a: V) -> Result<V> {
    let id = s(&a["id"]);
    match op {
        "artwork" => return artwork::resolve(app, shared, &a),
        "window" => {
            let w = app.get_webview_window("main").context("窗口不可用")?;
            match s(&a) {
                "min" => hide_window(app)?,
                "max" => {
                    if w.is_maximized()? {
                        w.unmaximize()?
                    } else {
                        w.maximize()?
                    }
                }
                "close" => w.close()?,
                _ => bail!("未知窗口操作"),
            }
            return Ok(V::Null);
        }
        "project" => {
            launch::open(
                match s(&a) {
                    "github" => "https://github.com/azathrix/LunaPort",
                    "website" => "https://azathrix.github.io/LunaPort/",
                    _ => bail!("未知链接"),
                },
                "",
                None,
            )?;
            return Ok(V::Null);
        }
        "storage" => return directory(shared, &a),
        "pick" => return Ok(json!(pick(s(&a), "选择文件"))),
        "import" => {
            let Some(p) = pick("import", "导入配置") else {
                return Ok(V::Null);
            };
            ensure!(p.metadata()?.len() <= 64000, "配置过大");
            let d: V = serde_json::from_slice(&fs::read(p)?)?;
            return Ok(json!({"name":s(&d["name"]),"source":s(&d["source"])}));
        }
        "launcherCheck" | "launcherDownload" => {
            return release::run(shared, app, op == "launcherDownload", &a)
        }
        "check" => return queue::check(shared, app, &a),
        "locate" => return locate(shared, id),
        "uninstall" => return uninstall(shared, id),
        _ => (),
    }
    let mut db = shared.lock();
    if db.installing && matches!(op, "download" | "all" | "resume" | "start") {
        bail!("月港正在更新，请稍后再试")
    }
    match op {
        "load" => {
            if db.found.is_null() {
                drop(db);
                let found = catalog::scan();
                db = shared.lock();
                if db.found.is_null() {
                    db.found = found;
                }
            }
        }
        "scan" => {
            drop(db);
            let found = catalog::scan();
            db = shared.lock();
            db.found = found;
        }
        "add" => db.add(id)?,
        "prefs" => db.edit(|d| {
            for k in [
                "reduced",
                "managed",
                "auto",
                "launcherAuto",
                "trayOnLaunch",
                "art",
            ] {
                d[k] = json!(yes(&a[k]));
            }
            d["lang"] = json!(if a["lang"] == "en" { "en" } else { "zh" })
        })?,
        "save" => db.save(&a)?,
        "proxies" => {
            let p = net::normalize(&a)?;
            db.edit(|d| d["proxies"] = p.clone())?;
            return Ok(p);
        }
        "remove" => db.remove(id)?,
        "all" => {
            for id in db.ids() {
                let g = db.game(&id)?;
                if array(&a["ids"]).contains(&g["id"])
                    && yes(&g["ready"])
                    && yes(&g["update"])
                    && (yes(&g["direct"]) || db.manifests.contains_key(&id))
                {
                    db.enqueue(&id, app)?;
                }
            }
        }
        _ => {
            let g = db.game(id)?;
            match op {
                "select" => {
                    db.edit(|d| d["last"] = json!(id))?;
                    return Ok(V::Null);
                }
                "feed" => {
                    if !yes(&db.data["art"]) || yes(&g["custom"]) {
                        return Ok(V::Null);
                    }
                    if id == "silver" {
                        drop(db);
                        return Ok(silver::feed());
                    }
                    let proxy = db.proxy(s(&g["region"]))?;
                    let lang = s(&db.data["lang"]).to_owned();
                    drop(db);
                    return net::feed(&net::client(&proxy, false)?, &g, &lang);
                }
                "site" | "post" => {
                    let link = if op == "site" {
                        s(&g["site"])
                    } else {
                        ensure!(net::post_allowed(&g, s(&a["link"])), "不支持的公告地址");
                        s(&a["link"])
                    };
                    launch::open(net::https(link)?.as_str(), "", None)?;
                    return Ok(V::Null);
                }
                "folder" => {
                    let file = if yes(&g["ready"]) {
                        path(&g["exe"])
                    } else {
                        path(&g["launcher"])
                    };
                    launch::assert_exe(file)?;
                    let explorer = PathBuf::from(
                        std::env::var_os("SystemRoot").context("Windows 目录不可用")?,
                    )
                    .join("explorer.exe");
                    launch::open(
                        &explorer.to_string_lossy(),
                        &format!("/select,\"{}\"", file.display()),
                        None,
                    )?;
                    return Ok(V::Null);
                }
                "start" => {
                    drop(db);
                    return start(shared, app, g, yes(&a["official"]));
                }
                "export" => {
                    drop(db);
                    if let Some(p) = FileDialog::new()
                        .add_filter("JSON", &["json"])
                        .set_file_name("game.json")
                        .save_file()
                    {
                        ensure!(
                            p.extension()
                                .is_some_and(|x| x.eq_ignore_ascii_case("json")),
                            "请选择 JSON 文件"
                        );
                        fs::write(
                            p,
                            serde_json::to_vec_pretty(
                                &json!({"name":g["name"],"source":g["source"]}),
                            )?,
                        )?;
                    }
                    return Ok(V::Null);
                }
                "download" => db.enqueue(id, app)?,
                "cancel" | "pause" | "resume" => db.control(app, id, op)?,
                _ => bail!("未知操作"),
            }
        }
    }
    let result = db.snapshot();
    drop(db);
    queue::pump(app, shared);
    result
}
