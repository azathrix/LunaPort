use crate::*;
use std::io::Write;

pub struct Library {
    pub home: PathBuf,
    pub data: V,
    pub found: V,
    pub remote: HashMap<String, V>,
    pub manifests: HashMap<String, Arc<plans::Plan>>,
    pub jobs: HashMap<String, queue::Job>,
    pub order: std::collections::VecDeque<String>,
    pub active: Option<String>,
    pub pumping: bool,
    pub locked: HashSet<String>,
    pub first_check: bool,
    pub test: bool,
    pub installing: bool,
    pub updating: bool,
    pub candidate: Option<release::Asset>,
}
impl Library {
    pub fn open(home: PathBuf, test: bool) -> Result<Self> {
        fs::create_dir_all(&home)?;
        let file = home.join("library.json");
        let mut data = json!({
            "librarySchema": 1, "items": {}, "auto": !test, "art": !test, "managed": false,
            "lang": "zh", "last": "genshin", "launcherAuto": !test,
            "trayOnLaunch": true, "reduced": false
        });
        let mut migrate = false;
        if file.try_exists()? {
            let bytes = fs::read(&file)?;
            let old: V =
                serde_json::from_slice(bytes.strip_prefix(b"\xef\xbb\xbf").unwrap_or(&bytes))
                    .context("游戏库解析失败，原文件已保留")?;
            ensure!(old["items"].is_object(), "游戏库格式不正确");
            for k in ["membership", "activity"] {
                ensure!(old[k].is_null() || old[k].is_object(), "游戏库格式不正确")
            }
            data.as_object_mut()
                .unwrap()
                .extend(old.as_object().unwrap().clone());
            // Electron and Tauri share this directory. Keep old installation roots
            // in place and save the exact pre-upgrade bytes before the first write.
            if old.get("librarySchema").is_none() {
                let backup = home.join("library.pre-1.1.json");
                if !backup.try_exists()? {
                    let mut tmp = tempfile::NamedTempFile::new_in(&home)?;
                    tmp.write_all(&bytes)?;
                    tmp.as_file().sync_all()?;
                    tmp.persist_noclobber(&backup)
                        .context("无法备份旧版游戏库，原文件已保留")?;
                }
                ensure!(backup.is_file(), "无法备份旧版游戏库，原文件已保留");
                migrate = true;
            }
        }
        let mut db = Self {
            home,
            data,
            found: json!({}),
            remote: Default::default(),
            manifests: Default::default(),
            jobs: Default::default(),
            order: Default::default(),
            active: None,
            pumping: false,
            locked: Default::default(),
            first_check: true,
            test,
            installing: false,
            updating: false,
            candidate: None,
        };
        if migrate {
            db.edit(|_| {})?;
        }
        Ok(db)
    }
    pub fn edit(&mut self, change: impl FnOnce(&mut V)) -> Result<()> {
        let mut next = self.data.clone();
        change(&mut next);
        let mut temp = tempfile::NamedTempFile::new_in(&self.home)?;
        temp.write_all(&serde_json::to_vec_pretty(&next)?)?;
        temp.as_file().sync_all()?;
        temp.persist(self.home.join("library.json"))?;
        self.data = next;
        Ok(())
    }
    pub fn directory(&self, k: &str) -> PathBuf {
        self.data[k].as_str().map(PathBuf::from).unwrap_or_else(|| {
            if k == "gamesDir" {
                PathBuf::from(std::env::var_os("USERPROFILE").unwrap_or_default())
                    .join(r"Games\LunaPort")
            } else {
                std::env::temp_dir().join(r"LunaPort\Downloads")
            }
        })
    }
    pub fn proxy(&self, scope: &str) -> Result<V> {
        Ok(net::normalize(&self.data["proxies"])?[scope].clone())
    }
    pub fn save(&mut self, a: &V) -> Result<()> {
        let existing = s(&a["id"]);
        let id = if existing.is_empty() {
            format!("local-{}", uuid::Uuid::new_v4())
        } else {
            existing.to_owned()
        };
        let id = id.as_str();
        ensure!(!self.busy(id), "请先取消下载");
        let old = if existing.is_empty() {
            V::Null
        } else {
            self.game(id)?
        };
        let name = s(&a["name"]).trim().chars().take(60).collect::<String>();
        ensure!(!name.is_empty(), "请填写游戏名称");
        let mut binding = json!({"name":name});
        for key in ["bg", "iconPath", "exe", "launcher"] {
            let value = s(&a[key]).trim();
            if value.is_empty() {
                continue;
            }
            let p = Path::new(value);
            if matches!(key, "bg" | "iconPath") {
                if key == "iconPath" && !id.starts_with("local-") {
                    continue;
                }
                ensure!(
                    storage::local(p) && p.is_file() && catalog::media_path(p, key == "iconPath"),
                    "图标或背景路径无效"
                );
            } else {
                launch::assert_exe(p)?;
                if key == "exe" && !id.starts_with("local-") {
                    let sibling = id
                        .strip_suffix("-global")
                        .map(str::to_owned)
                        .unwrap_or_else(|| format!("{id}-global"));
                    let other = self.data["items"][&sibling]["exe"]
                        .as_str()
                        .or(self.found[&sibling]["exe"].as_str());
                    ensure!(
                        self.data["membership"][&sibling] == false
                            || !other.is_some_and(|x| storage::same(Path::new(x), p)),
                        "国服和外服不能绑定同一个游戏程序"
                    );
                }
                if self.found[id][key] == value {
                    continue;
                }
            }
            binding[key] = json!(value);
        }
        let previous = &self.data["items"][id];
        if yes(&old["direct"]) {
            if old["directRoot"].is_string() && old["exe"] == binding["exe"] {
                for k in ["local", "directRoot", "originalExe"] {
                    binding[k] = old[k].clone()
                }
            }
        } else {
            if !s(&a["source"]).trim().is_empty() {
                binding["source"] = json!(net::https(s(&a["source"]).trim())?.as_str())
            }
            if id.starts_with("local-") {
                ensure!(
                    binding["exe"].is_string()
                        || binding["launcher"].is_string()
                        || binding["source"].is_string(),
                    "请选择程序或填写清单"
                );
            }
            if previous["exe"] == binding["exe"] {
                ensure!(
                    !previous["packageRoot"].is_string() || previous["source"] == binding["source"],
                    "请先卸载原清单管理的游戏，或重新定位后再更换清单"
                );
                if previous["source"] == binding["source"] {
                    for k in ["packageRoot", "originalExe", "local"] {
                        binding[k] = previous[k].clone()
                    }
                }
            }
        }
        if yes(&a["assist"]) {
            let mut info = binding.clone();
            info["id"] = json!(id);
            for k in ["launcher", "exe"] {
                if info[k].is_null() {
                    info[k] = self.found[id][k].clone()
                }
            }
            ensure!(
                launch::target(&info).is_some(),
                "请检查国服安装目录和月港启动助手"
            );
            binding["assist"] = json!(true);
        }
        self.edit(|d| {
            d["items"][id] = binding;
            d["last"] = json!(id)
        })?;
        self.invalidate(id);
        Ok(())
    }
    pub fn invalidate(&mut self, id: &str) {
        self.remote.remove(id);
        self.jobs.remove(id);
        self.manifests.remove(id);
        self.order.retain(|x| x != id);
    }
    pub fn remove(&mut self, id: &str) -> Result<()> {
        ensure!(!self.busy(id), "无法移除，请检查下载任务");
        let g = self.game(id)?;
        let first = self.ids().into_iter().find(|x| x != id).unwrap_or_default();
        self.edit(|d| {
            if yes(&g["custom"]) {
                for k in ["items", "activity"] {
                    if let Some(obj) = d[k].as_object_mut() {
                        obj.remove(id);
                    }
                }
            } else {
                d["membership"][id] = json!(false);
            }
            if d["last"] == id {
                d["last"] = json!(first)
            }
        })?;
        self.invalidate(id);
        Ok(())
    }
    pub fn add(&mut self, id: &str) -> Result<()> {
        ensure!(catalog::def(id).is_some(), "未知游戏");
        self.edit(|d| {
            d["membership"][id] = json!(true);
            d["last"] = json!(id)
        })
    }
    pub fn detach(&mut self, id: &str) -> Result<()> {
        self.edit(|d| {
            let b = &mut d["items"][id];
            let exe = b["originalExe"].clone();
            if let Some(obj) = b.as_object_mut() {
                for k in ["exe", "originalExe", "local", "directRoot", "packageRoot"] {
                    obj.remove(k);
                }
            }
            if path(&exe).is_file() {
                b["exe"] = exe
            }
        })?;
        self.invalidate(id);
        Ok(())
    }
}
