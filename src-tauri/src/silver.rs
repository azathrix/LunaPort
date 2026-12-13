use crate::*;
use winreg::{
    enums::{HKEY_CURRENT_USER, HKEY_LOCAL_MACHINE},
    RegKey,
};

const LAUNCHER: &str = "SilverPalaceLauncherCN";
const CLIENT: &str = "SilverPalaceClient.exe";
const SHIPPING: &str = r"SilverPalace\Binaries\Win64\SilverPalaceClient-Win64-Shipping.exe";

fn config_dir() -> Option<PathBuf> {
    let base = PathBuf::from(std::env::var_os("APPDATA")?);
    base.is_absolute().then(|| base.join(LAUNCHER))
}
fn text(file: &Path, limit: u64) -> Option<String> {
    if file.metadata().ok()?.len() > limit {
        return None;
    }
    let raw = fs::read_to_string(file).ok()?;
    Some(raw.trim_start_matches('\u{feff}').trim().into())
}
fn bound_game(config: &Path) -> Option<PathBuf> {
    // Only the first line contains the JSON array. The field name is literal.
    let raw = text(&config.join("game_install_binding.conf.dat"), 64 << 10)?;
    let rows: V = serde_json::from_str(raw.lines().next()?).ok()?;
    array(&rows)
        .iter()
        .filter_map(|x| x["SilverPalacerPath"].as_str())
        .map(PathBuf::from)
        .find(|dir| valid_game(dir))
}
fn registered() -> Option<PathBuf> {
    let key = r"SOFTWARE\Microsoft\Windows\CurrentVersion\Uninstall\SilverPalaceLauncherCN";
    [HKEY_LOCAL_MACHINE, HKEY_CURRENT_USER]
        .into_iter()
        .find_map(|root| {
            let entry = RegKey::predef(root).open_subkey(key).ok()?;
            let dir = PathBuf::from(entry.get_value::<String, _>("InstallLocation").ok()?);
            (storage::local(&dir) && dir.join("Launcher.exe").is_file()).then_some(dir)
        })
}
fn valid_game(dir: &Path) -> bool {
    if !storage::local(dir) || !dir.join(CLIENT).is_file() || !dir.join(SHIPPING).is_file() {
        return false;
    }
    let env = dir.join(r"SilverPalace\Saved\Env\LaunchEnv.ini");
    // A fresh installation may not have written LaunchEnv.ini yet.
    if let Some(ini) = text(&env, 4096) {
        if let Some(region) = ini
            .lines()
            .find_map(|line| line.trim().strip_prefix("LaunchRegion="))
        {
            return region.trim().eq_ignore_ascii_case("cn_release");
        }
    }
    true
}

pub fn scan(roots: &[PathBuf], system: bool) -> V {
    let binding = if system {
        config_dir().and_then(|p| bound_game(&p))
    } else {
        None
    };
    let registry = if system { registered() } else { None };
    locate(roots, binding, registry)
}
fn locate(roots: &[PathBuf], binding: Option<PathBuf>, registry: Option<PathBuf>) -> V {
    let launch_dirs: Vec<_> = registry
        .into_iter()
        .chain(roots.iter().map(|root| root.join(LAUNCHER)))
        .collect();
    let game = binding.or_else(|| {
        launch_dirs
            .iter()
            .map(|d| d.join("Silver Palace"))
            .find(|p| valid_game(p))
    });
    let launcher = game
        .as_deref()
        .and_then(Path::parent)
        .filter(|parent| launch_dirs.iter().any(|d| storage::same(parent, d)))
        .map(|d| d.join("Launcher.exe"))
        .filter(|p| p.is_file())
        .or_else(|| {
            launch_dirs
                .iter()
                .map(|d| d.join("Launcher.exe"))
                .find(|p| p.is_file())
        });
    json!({"exe":game.map(|d| d.join(CLIENT)), "launcher":launcher})
}

pub fn version(exe: &Path) -> Option<String> {
    if !exe.file_name()?.eq_ignore_ascii_case(CLIENT) {
        return None;
    }
    let root = exe.parent()?.join("SilverPalace");
    [r"Saved\Version\Version.txt", r"Content\Paks\version.txt"]
        .into_iter()
        .find_map(|name| {
            let raw = text(&root.join(name), 128)?;
            let tag = raw.strip_prefix("version:").unwrap_or(&raw).trim();
            catalog::version(tag).map(|_| tag.to_string())
        })
}

fn template() -> Option<(PathBuf, V)> {
    let dir = config_dir()?.join("template");
    let raw = text(&dir.join("manifest.json"), 512 << 10)?;
    Some((dir, serde_json::from_str(&raw).ok()?))
}
fn current(slot: &V, time: u64) -> bool {
    slot["startTime"].as_u64().unwrap_or(0) <= time
        && slot["endTime"].as_u64().is_none_or(|t| t == 0 || t > time)
}
pub fn background() -> Option<PathBuf> {
    let (dir, manifest) = template()?;
    let time = now();
    array(&manifest["modules"]["mainThumbnail"])
        .iter()
        .filter(|slot| current(slot, time))
        .find_map(|slot| cover(&dir, &slot["langs"]["zh_CN"]))
}
fn cover(dir: &Path, info: &V) -> Option<PathBuf> {
    let relative = info["local"]
        .as_str()?
        .strip_prefix("localization/zh_CN/assets/")?;
    storage::relative(relative).ok()?;
    if relative.contains('/')
        || !matches!(
            Path::new(relative).extension()?.to_str()?,
            "png" | "jpg" | "jpeg" | "webp"
        )
    {
        return None;
    }
    let base = dir.join(r"localization\zh_CN\assets");
    let file = base.join(relative);
    if !storage::same(&file, &file.canonicalize().ok()?) || file.metadata().ok()?.len() > 24 << 20 {
        return None;
    }
    storage::file_ok(&file).ok()?;
    Some(file)
}
pub fn feed() -> V {
    let posts = template()
        .map(|(_, m)| announcements(&m, now()))
        .unwrap_or_default();
    json!({"posts":posts})
}
fn announcements(m: &V, time: u64) -> Vec<V> {
    let mut slots = array(&m["modules"]["announcements"])
        .iter()
        .filter(|slot| current(slot, time))
        .collect::<Vec<_>>();
    slots.sort_by_key(|slot| slot["sort"].as_u64().unwrap_or(u64::MAX));
    let mut seen = HashSet::new();
    slots
        .into_iter()
        .filter_map(|slot| {
            let p = &slot["langs"]["zh_CN"];
            let title = s(&p["content"]).trim();
            let link = s(&p["link"]);
            if title.is_empty() || !allowed(link) || !seen.insert(link) {
                return None;
            }
            Some(json!({"title":title,"link":link,"date":s(&p["date"])}))
        })
        .take(3)
        .collect()
}
pub fn allowed(link: &str) -> bool {
    link.strip_prefix("https://silverpalace.leyuansu.com/zh-cn/newsDetail?id=")
        .is_some_and(|id| {
            !id.is_empty() && id.len() <= 16 && id.bytes().all(|b| b.is_ascii_digit())
        })
}

#[cfg(test)]
mod tests {
    use super::*;

    fn create(dir: &Path, name: &str, value: &str) -> Result<PathBuf> {
        let file = dir.join(name);
        fs::create_dir_all(file.parent().unwrap())?;
        fs::write(&file, value)?;
        Ok(file)
    }

    #[test]
    fn scan_cn_game_not_launcher_or_incomplete_install() -> Result<()> {
        let tmp = tempfile::tempdir()?;
        let root = tmp.path().join(LAUNCHER);
        let launcher = create(&root, "Launcher.exe", "")?;
        let game = root.join("Silver Palace");
        let exe = create(&game, CLIENT, "")?;
        let mut lib = Library::open(tmp.path().join("home"), true)?;
        let roots = [tmp.path().to_owned()];
        lib.found = catalog::scan_at(&roots);
        assert!(lib.ids().is_empty());
        create(&game, SHIPPING, "")?;
        create(
            &game,
            r"SilverPalace\Content\Paks\version.txt",
            "version: 1.0.0.0",
        )?;
        lib.found = catalog::scan_at(&roots);
        assert_eq!(lib.ids(), ["silver"]);
        let g = lib.game("silver")?;
        assert_eq!(g["local"], "1.0.0.0");
        assert_eq!(g["exe"], json!(exe));
        assert!(yes(&g["launcherOnly"]) && !yes(&g["managedInstall"]));
        let plan = launch::plan(&g, false)?;
        assert_eq!(plan.exe, launcher);
        assert!(plan.official && plan.args.is_empty());
        create(
            &game,
            r"SilverPalace\Saved\Version\Version.txt",
            "1.0.1.3\n",
        )?;
        assert_eq!(lib.game("silver")?["local"], "1.0.1.3");
        lib.add("silver-global")?;
        let global = lib.game("silver-global")?;
        assert!(!yes(&global["official"]) && !yes(&global["ready"]));
        create(
            &game,
            r"SilverPalace\Saved\Env\LaunchEnv.ini",
            "[Env]\nLaunchRegion=global_release",
        )?;
        assert!(scan(&roots, false)["exe"].is_null());
        Ok(())
    }

    #[test]
    fn separate_game_binding_and_registered_launcher() -> Result<()> {
        let tmp = tempfile::tempdir()?;
        let game = tmp.path().join("游戏 安装");
        let dir = tmp.path().join("official");
        let launcher = create(&dir, "Launcher.exe", "")?;
        let client = create(&game, CLIENT, "")?;
        create(&game, SHIPPING, "")?;
        let binding = json!([{"SilverPalacerPath":game,"version":1}]);
        create(
            tmp.path(),
            "game_install_binding.conf.dat",
            &format!("{binding}\r\nmetadata"),
        )?;
        let location = locate(&[], bound_game(tmp.path()), Some(dir));
        assert_eq!(location["exe"], json!(client));
        assert_eq!(location["launcher"], json!(launcher));
        Ok(())
    }

    #[test]
    fn news_and_cover_are_scoped_to_the_cn_launcher() -> Result<()> {
        let tmp = tempfile::tempdir()?;
        let good = "https://silverpalace.leyuansu.com/zh-cn/newsDetail?id=28";
        let slot = |link: &str, start: u64, end: u64| {
            json!({"startTime":start,"endTime":end,
            "langs":{"zh_CN":{"link":link,"content":"公测常见问题"}}})
        };
        let m = json!({"modules":{"announcements":[slot(good,1,30),slot(good,2,30),slot("https://example.org/",1,30)]}});
        assert_eq!(announcements(&m, 10).len(), 1);
        assert!(announcements(&m, 30).is_empty() && announcements(&m, 0).is_empty());
        assert!(net::post_allowed(catalog::def("silver").unwrap(), good));
        assert!(!net::post_allowed(
            catalog::def("silver-global").unwrap(),
            good
        ));
        assert!(!allowed(&format!("{good}&next=bad")));
        let art = "localization/zh_CN/assets/cover.png";
        let file = create(tmp.path(), art, "fixture")?;
        assert!(storage::same(
            &cover(tmp.path(), &json!({"local":art})).unwrap(),
            &file
        ));
        assert!(cover(
            tmp.path(),
            &json!({"local":"localization/zh_CN/assets/../other.png"})
        )
        .is_none());
        Ok(())
    }

    #[test]
    #[ignore = "reads installed Silver Palace metadata without starting the game"]
    fn installed_silver() -> Result<()> {
        let tmp = tempfile::tempdir()?;
        let mut db = Library::open(tmp.path().to_owned(), true)?;
        db.found = catalog::scan();
        let g = db.game("silver")?;
        let plan = launch::plan(&g, false)?;
        assert!(plan.official && plan.exe.is_file() && plan.args.is_empty());
        assert_eq!(plan.exe.file_name().unwrap(), "Launcher.exe");
        assert_eq!(path(&g["exe"]).file_name().unwrap(), CLIENT);
        assert!(g["local"].is_string());
        assert!(background().is_some());
        let feed = feed();
        let posts = array(&feed["posts"]);
        assert!(!posts.is_empty() && posts.iter().all(|p| allowed(s(&p["link"]))));
        println!(
            "CN client {} / official launcher / official cover / {} current announcements",
            s(&g["local"]),
            posts.len()
        );
        Ok(())
    }
}
