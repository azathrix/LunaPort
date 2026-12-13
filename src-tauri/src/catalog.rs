use crate::*;
use std::sync::LazyLock;

pub static GAMES: LazyLock<Vec<V>> = LazyLock::new(|| {
    serde_json::from_str(include_str!(concat!(env!("OUT_DIR"), "/games.json")))
        .expect("bundled game catalog")
});
pub fn def(id: &str) -> Option<&'static V> {
    GAMES.iter().find(|g| g["id"] == id)
}
pub fn version(v: &str) -> Option<[u64; 4]> {
    let mut x = [0; 4];
    let mut n = 0;
    for (i, p) in v.split('.').enumerate() {
        if i >= 4 || p.is_empty() || p.len() > 8 || !p.bytes().all(|b| b.is_ascii_digit()) {
            return None;
        }
        x[i] = p.parse().ok()?;
        n += 1;
    }
    (n >= 2).then_some(x)
}
pub fn versioned(root: &Path, name: &str) -> Option<PathBuf> {
    fs::read_dir(root)
        .ok()?
        .flatten()
        .filter_map(|e| {
            let v = version(e.file_name().to_str()?)?;
            let p = e.path().join(name);
            p.is_file().then_some((v, p))
        })
        .max()
        .map(|x| x.1)
}
fn installed_version(exe: &Path) -> Option<String> {
    let ini = fs::read_to_string(exe.parent()?.join("config.ini")).ok()?;
    if !ini.lines().any(|l| l.trim_end() == "channel=1") {
        return None;
    }
    ini.lines()
        .find_map(|l| l.strip_prefix("game_version="))
        .map(str::trim)
        .filter(|v| version(v).is_some())
        .map(String::from)
}
pub fn scan() -> V {
    let mut roots = Vec::new();
    for letter in 'C'..='Z' {
        let root = PathBuf::from(format!("{letter}:\\"));
        if !root.is_dir() {
            continue;
        }
        for sub in [
            "",
            "Games",
            "Game",
            "游戏",
            "Program Files",
            "Program Files (x86)",
        ] {
            let p = root.join(sub);
            if p.is_dir() {
                roots.push(p);
            }
        }
    }
    scan_locations(&roots, true)
}
#[cfg(test)]
pub fn scan_at(roots: &[PathBuf]) -> V {
    scan_locations(roots, false)
}
fn scan_locations(roots: &[PathBuf], system: bool) -> V {
    let mut locations = json!({});
    let find = |s: &str| {
        roots
            .iter()
            .map(|r| r.join(s.replace('/', "\\")))
            .find(|p| p.is_file())
    };
    for g in GAMES.iter() {
        let id = s(&g["id"]);
        if id == "silver" {
            locations[id] = silver::scan(roots, system);
            continue;
        }
        let mut exe = find(s(&g["exe"]));
        let mut launcher = if g["region"] == "global" {
            None
        } else if g["biz"].is_string() {
            find("HoYoPlay/launcher.exe")
        } else {
            find(s(&g["launcher"]))
        };
        if let Some(base) = g["versioned"].as_str() {
            launcher = roots
                .iter()
                .find_map(|r| versioned(&r.join(base), "launcher.exe"));
        }
        let mut marker = find(s(&g["marker"]));
        if id == "yysls" {
            'outer: for r in roots {
                let base = r.join("yysls");
                for ed in ["yysls_medium", "yysls_fast"] {
                    for bin in ["Win64r", "Win64rh"] {
                        let p = base
                            .join(ed)
                            .join(r"Engine\Binaries")
                            .join(bin)
                            .join("yysls.exe");
                        if p.is_file() {
                            exe = Some(p);
                            launcher = Some(base.join("launcher.exe")).filter(|l| l.is_file());
                            break 'outer;
                        }
                    }
                }
            }
        } else if matches!(id, "nikki" | "calabiyau") {
            marker = None;
            exe = None;
            for r in roots {
                let p = r.join(s(&g["exe"]).replace('/', "\\"));
                if p.is_file() && (!g["marker"].is_string() || r.join(s(&g["marker"])).is_file()) {
                    exe = Some(p);
                    launcher =
                        Some(r.join(s(&g["launcher"]).replace('/', "\\"))).filter(|l| l.is_file());
                    break;
                }
            }
        }
        locations[id] = json!({"exe":exe,"launcher":launcher,"marker":marker});
    }
    locations
}
pub fn usage(data: &V, id: &str, now: u64) -> Vec<u64> {
    array(&data["activity"][id]["launches"])
        .iter()
        .filter_map(V::as_u64)
        .filter(|&x| x <= now && now - x < 30 * 86400000)
        .collect()
}
pub fn activity(times: &[u64]) -> V {
    json!({"plays":times.len(),"lastPlay":times.last().copied().unwrap_or(0)})
}
impl Library {
    pub fn ids(&self) -> Vec<String> {
        let mut ids: Vec<_> = GAMES
            .iter()
            .filter_map(|g| {
                let id = s(&g["id"]);
                self.data["membership"][id]
                    .as_bool()
                    .unwrap_or_else(|| {
                        self.data["items"][id].is_object()
                            || self.found[id]["exe"].is_string()
                            || self.found[id]["marker"].is_string()
                    })
                    .then(|| id.to_owned())
            })
            .collect();
        if let Some(items) = self.data["items"].as_object() {
            ids.extend(items.keys().filter(|id| id.starts_with("local-")).cloned())
        }
        ids
    }
    pub fn game(&self, id: &str) -> Result<V> {
        ensure!(self.ids().iter().any(|x| x == id), "未找到游戏");
        let b = &self.data["items"][id];
        let f = &self.found[id];
        let mut g=def(id).cloned().unwrap_or_else(||json!({"id":id,"custom":true,"region":"local","brand":"本地","en":"LOCAL GAME","color":"#ade6ff"}));
        for k in ["exe", "launcher"] {
            g[k] = b[k].as_str().map(V::from).unwrap_or_else(|| f[k].clone());
        }
        for k in [
            "name",
            "bg",
            "iconPath",
            "assist",
            "directRoot",
            "packageRoot",
            "originalExe",
            "source",
            "local",
        ] {
            if !b[k].is_null() {
                g[k] = b[k].clone()
            }
        }
        let ready = path(&g["exe"]).is_file();
        g["ready"] = json!(ready);
        g["official"] = json!(path(&g["launcher"]).is_file());
        g["direct"] = json!(g["entry"].is_string());
        g["canAssist"] = json!(launch::target(&g).is_some());
        g["launcherOnly"] = json!(
            !(yes(&g["canAssist"]) && yes(&g["assist"]))
                && launch::official(&g).is_some_and(|x| x.exe.is_file())
        );
        if !ready {
            g["local"] = V::Null
        } else if id == "silver" && !g["source"].is_string() {
            g["local"] = json!(silver::version(path(&g["exe"])));
        } else if g["biz"].is_string() && !g["directRoot"].is_string() {
            g["local"] = json!(installed_version(path(&g["exe"])));
        }
        if let Some(info) = self.remote.get(id) {
            for key in ["remote", "pre", "art", "local"] {
                if !info[key].is_null() && !(key == "local" && g["directRoot"].is_string()) {
                    g[key] = info[key].clone()
                }
            }
        }
        g["update"] = json!(
            g["remote"].is_string()
                && if g["local"].is_string() {
                    version(s(&g["remote"])) > version(s(&g["local"]))
                } else {
                    g["source"].is_string()
                }
        );
        g["managedInstall"] = json!(storage::managed(&self.home, &g).is_some());
        g["job"] = self
            .jobs
            .get(id)
            .map(|j| j.view.clone())
            .unwrap_or_default();
        g.as_object_mut().unwrap().extend(
            activity(&usage(&self.data, id, now()))
                .as_object()
                .unwrap()
                .clone(),
        );
        Ok(g)
    }
    pub fn snapshot(&self) -> Result<V> {
        let ids = self.ids();
        let rows = ids
            .iter()
            .map(|id| self.game(id))
            .collect::<Result<Vec<_>>>()?;
        let available: Vec<_> = GAMES
            .iter()
            .filter(|g| !ids.iter().any(|id| g["id"] == *id))
            .map(|g| {
                let mut item = g.clone();
                for key in ["exe", "launcher", "marker"] {
                    item.as_object_mut().unwrap().remove(key);
                }
                item["direct"] = json!(item["entry"].is_string());
                let id = s(&g["id"]);
                let exe = self.data["items"][id]["exe"]
                    .as_str()
                    .or(self.found[id]["exe"].as_str());
                item["ready"] = json!(exe.is_some_and(|e| Path::new(e).is_file()));
                item
            })
            .collect();
        let last = ids
            .iter()
            .find(|id| self.data["last"] == **id)
            .or(ids.first());
        let mut out = json!({
            "rows": rows, "available": available, "version": VERSION, "startupCheck": !self.test,
            "scanTest": self.test && std::env::args_os().any(|a| a == "--scan-library"),
            "last": last.cloned().unwrap_or_default(), "proxies": net::normalize(&self.data["proxies"])?
        });
        for k in [
            "auto",
            "art",
            "managed",
            "lang",
            "launcherAuto",
            "trayOnLaunch",
            "reduced",
        ] {
            out[k] = self.data[k].clone()
        }
        for k in ["gamesDir", "cacheDir"] {
            out[k] = json!(self.directory(k));
        }
        Ok(out)
    }
}

pub fn media(app: &App, out: &mut V) -> Result<()> {
    let online = yes(&out["art"]);
    for g in out["rows"].as_array_mut().into_iter().flatten() {
        let mut bg = path(&g["bg"]).to_owned();
        if bg.as_os_str().is_empty() && g["id"] == "silver" {
            bg = silver::background().unwrap_or_default();
        }
        if bg.as_os_str().is_empty() && g["id"] == "azur" && yes(&g["ready"]) {
            if let Some(root) = path(&g["exe"]).parent().and_then(Path::parent) {
                bg = fs::read_dir(root.join("AppData/MediaCache"))
                    .into_iter()
                    .flatten()
                    .flatten()
                    .map(|e| e.path())
                    .filter(|p| {
                        p.file_name()
                            .and_then(|n| n.to_str())
                            .is_some_and(|n| n.starts_with("bg_") && n.ends_with(".png"))
                    })
                    .max()
                    .unwrap_or_default();
            }
        }
        for (key, file) in [("picture", bg), ("icon", path(&g["iconPath"]).to_owned())] {
            if file.is_file() && media_path(&file, key == "icon") {
                app.asset_protocol_scope().allow_file(&file)?;
                let stamp = fs::metadata(&file)?
                    .modified()?
                    .duration_since(std::time::UNIX_EPOCH)
                    .unwrap_or_default()
                    .as_millis() as u64;
                g[key] = json!({"path":file,"stamp":stamp});
            }
        }
        if g["icon"].is_null() && (!online || g["visual"].is_null()) {
            let exe = if yes(&g["ready"]) {
                path(&g["exe"])
            } else if g["id"] == "nte" {
                path(&g["launcher"])
            } else {
                continue;
            };
            if exe.is_file() {
                g["icon"] = json!(launch::icon(exe).ok());
            }
        }
    }
    Ok(())
}
pub fn media_path(p: &Path, icon: bool) -> bool {
    let ext = p
        .extension()
        .unwrap_or_default()
        .to_string_lossy()
        .to_lowercase();
    matches!(ext.as_str(), "png" | "jpg" | "jpeg" | "webp")
        || if icon {
            ext == "ico"
        } else {
            matches!(ext.as_str(), "mp4" | "webm")
        }
}
