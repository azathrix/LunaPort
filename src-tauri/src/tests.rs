use crate::catalog::{def, version};
use crate::*;
use sha2::{Digest, Sha256};

fn fixture() -> Result<(tempfile::TempDir, Library)> {
    let tmp = tempfile::tempdir()?;
    let db = Library::open(tmp.path().join("profile"), true)?;
    Ok((tmp, db))
}
fn file(p: &Path, data: &[u8]) -> Result<()> {
    fs::create_dir_all(p.parent().unwrap())?;
    fs::write(p, data)?;
    Ok(())
}

#[test]
fn catalog_separates_regions_and_ignores_shared_launcher() -> Result<()> {
    let (tmp, mut db) = fixture()?;
    assert_eq!(catalog::GAMES.len(), 26);
    assert_eq!(
        catalog::GAMES
            .iter()
            .filter(|g| g["entry"].is_string())
            .count(),
        10
    );
    file(&tmp.path().join("HoYoPlay/launcher.exe"), b"")?;
    let roots = [tmp.path().to_owned()];
    db.found = catalog::scan_at(&roots);
    assert!(db.ids().is_empty());
    let exe = tmp.path().join("Genshin Impact Game/YuanShen.exe");
    file(&exe, b"")?;
    file(
        &exe.with_file_name("config.ini"),
        b"channel=1\r\ngame_version=7.2.0\r\n",
    )?;
    db.found = catalog::scan_at(&roots);
    assert_eq!(db.ids(), ["genshin"]);
    assert_eq!(db.game("genshin")?["local"], "7.2.0");
    db.add("genshin-global")?;
    let other = db.game("genshin-global")?;
    assert!(other["launcher"].is_null() && other["exe"].is_null());
    assert_ne!(
        other["visual"]["icon"],
        db.game("genshin")?["visual"]["icon"]
    );
    assert!(db
        .save(&json!({"id":"genshin-global","name":"外服","exe":exe}))
        .is_err());
    db.remove("genshin")?;
    assert_eq!(db.ids(), ["genshin-global"]);
    Ok(())
}
#[test]
fn persistence_preserves_legacy_fields_and_activity() -> Result<()> {
    let (_tmp, mut db) = fixture()?;
    let time = now();
    db.edit(|d| {
        d["activity"]["wuwa"]["launches"] = json!([1, time - 1000, time]);
        d["extra"] = json!({"future":42});
    })?;
    db.add("wuwa")?;
    let reload = Library::open(db.home, true)?;
    assert_eq!(reload.data["extra"]["future"], 42);
    assert_eq!(reload.game("wuwa")?["plays"], 2);
    assert_eq!(reload.snapshot()?["last"], "wuwa");
    Ok(())
}
#[test]
fn electron_upgrade_is_lossless_and_idempotent() -> Result<()> {
    let tmp = tempfile::tempdir()?;
    let home = tmp.path().join("LunaPort");
    let config = home.join("library.json");
    let exe = home
        .join("packages/local-abc")
        .join("a".repeat(64))
        .join("game.exe");
    file(&exe, b"old install")?;
    let old = json!({
        "items":{"local-abc":{"exe":exe,"name":"旧游戏","source":"https://example.org/test.json","local":"1.0"}},
        "membership":{"wuwa":true,"genshin":false},
        "activity":{"wuwa":{"launches":[now()]}}, "last":"wuwa",
        "lang":"en", "proxies":{"launcher":{"mode":"system"}},
        "gamesDir":tmp.path().join("games"),"cacheDir":tmp.path().join("parts"),
        "art":true,"extra":{"preserve":true}
    });
    let bytes = serde_json::to_vec(&old)?;
    file(&config, &bytes)?;
    let mut db = Library::open(home.clone(), false)?;
    for (key, value) in old.as_object().unwrap() {
        assert_eq!(db.data[key], *value);
    }
    assert_eq!(db.game("wuwa")?["plays"], 1);
    assert!(yes(&db.game("local-abc")?["managedInstall"]));
    assert_eq!(db.data["trayOnLaunch"], true);
    assert_eq!(db.data["librarySchema"], 1);
    db.add("rail")?;
    let again = Library::open(home.clone(), false)?;
    assert!(again.game("rail").is_ok());
    assert_eq!(fs::read(home.join("library.pre-1.1.json"))?, bytes);
    assert_eq!(fs::read(exe)?, b"old install");
    Ok(())
}
#[test]
fn invalid_library_is_never_overwritten() -> Result<()> {
    let (tmp, db) = fixture()?;
    let p = db.home.join("library.json");
    fs::write(&p, b"{bad")?;
    assert!(Library::open(db.home, true).is_err());
    assert_eq!(fs::read(p)?, b"{bad");
    drop(tmp);
    Ok(())
}

#[test]
fn cn_start_options_and_assistance_are_path_bound() -> Result<()> {
    let (tmp, _) = fixture()?;
    let mut game = json!({"id":"azur","exe":tmp.path().join("AzurPromilia.exe")});
    assert_eq!(
        launch::plan(&game, false)?.args,
        "-dx11 -start=azurpromilia_launcher"
    );
    game["id"] = json!("azur-global");
    assert_eq!(launch::plan(&game, false)?.args, "");
    let exe = tmp.path().join("games/Endfield Game/Endfield.exe");
    let launcher = tmp.path().join("Launcher.exe");
    file(&launcher, b"")?;
    file(&exe, b"")?;
    let mut game = json!({"id":"endfield","exe":exe,"launcher":launcher});
    assert!(launch::target(&game).is_some());
    assert_eq!(
        launch::plan(&game, false)?.args,
        "--game=Endfield --reason=4"
    );
    game["exe"] = json!(tmp.path().join("Endfield.exe"));
    assert!(launch::target(&game).is_none());
    assert!(launch::plan(
        &json!({"id":"nte","exe":tmp.path().join("HTGame.exe")}),
        false
    )
    .is_err());
    let l = tmp.path().join("NTELauncher.exe");
    file(&l, b"")?;
    file(&tmp.path().join("NTELauncher/NTEGame.exe"), b"")?;
    file(
        &tmp.path()
            .join("Client/WindowsNoEditor/HT/Binaries/Win64/HTGame.exe"),
        b"",
    )?;
    assert_eq!(launch::target(&json!({"id":"nte","launcher":l})), Some(l));
    Ok(())
}
#[test]
fn launchers_pick_matching_versions() -> Result<()> {
    let (tmp, _) = fixture()?;
    for p in [
        "Client/Content/HD/a.pak",
        "Client/Content/UHD/b.pak",
        "launcher.exe",
        "1.9.0/xstarter.exe",
        "1.10.0/xstarter.exe",
    ] {
        file(&tmp.path().join(p), b"")?;
    }
    file(
        &tmp.path().join("launcherDownloadConfig/common.json"),
        br#"{"version":"3.8.0"}"#,
    )?;
    file(
        &tmp.path().join("launcherDownloadConfig/hd.json"),
        br#"{"version":"3.7.0"}"#,
    )?;
    let g = json!({"id":"wuwa-global","exe":tmp.path().join("Wuthering Waves.exe")});
    assert_eq!(launch::plan(&g, false)?.args, "-krqlv=uhd");
    let g = json!({"id":"nikki","exe":tmp.path().join("launcher.exe")});
    assert_eq!(
        launch::plan(&g, false)?.exe,
        tmp.path().join("1.10.0/xstarter.exe")
    );
    Ok(())
}
#[test]
fn manifest_rejects_paths_and_foreign_origins() -> Result<()> {
    for name in [
        "../escape",
        "dir/COn.txt",
        "d:/a",
        "dir\\a",
        "x:ads",
        "a//b",
        "b/.",
        "nul",
        "",
    ] {
        assert!(storage::relative(name).is_err(), "{name}");
    }
    let u = net::https("https://example.com/manifest.json")?;
    let mut doc = json!({"entry":"game.exe","version":"1.2","files":[{"path":"game.exe","sha256":"a".repeat(64),"size":10,"url":"https://example.com.evil.com/x"}]});
    assert!(plans::validate(&doc, &u).is_err());
    doc["files"][0]["url"] = json!("game.exe");
    assert!(plans::validate(&doc, &u).is_ok());
    doc["files"][0]["size"] = json!(0);
    assert!(plans::validate(&doc, &u).is_err());
    assert!(version("1.10") > version("1.9.9"));
    Ok(())
}
#[test]
fn install_from_cache_and_reuse_prior_version_without_network() -> Result<()> {
    let (tmp, mut db) = fixture()?;
    let data = b"verified file";
    let hash = hex(Sha256::digest(data));
    let source = "https://example.invalid/demo.json";
    db.edit(|d| {
        d["gamesDir"] = json!(tmp.path().join("games"));
        d["cacheDir"] = json!(tmp.path().join("parts"))
    })?;
    db.save(&json!({"name":"Test","source":source}))?;
    let id = s(&db.data["last"]).to_owned();
    let g = db.game(&id)?;
    let paths = storage::paths(&db, &g)?;
    let mut doc = json!({"entry":"bin/game.exe","version":"1.0","files":[{"path":"bin/game.exe","url":"game","size":data.len(),"sha256":hash}]});
    let u = net::https(source)?;
    let c = net::client(&V::Null, false)?;
    let m = plans::validate(&doc, &u)?;
    let part = paths.cache.join(&hash);
    file(&part, data)?;
    let mut done = 0;
    let exe = transfer::stage(&c, &m, &g, &paths, &Stop::default(), |n| done = n)?;
    assert_eq!(done, data.len() as u64);
    assert!(!part.exists());
    db.edit(|d| {
        let b = &mut d["items"][&id];
        b["exe"] = json!(exe);
        b["local"] = json!("1.0");
        b["packageRoot"] = json!(paths.root);
    })?;
    let g = db.game(&id)?;
    assert_eq!(storage::validate_removal(&db, &g)?, paths.root);
    doc["version"] = json!("1.1");
    let m = plans::validate(&doc, &u)?;
    let next = transfer::stage(&c, &m, &g, &paths, &Stop::default(), |_| {})?;
    assert_ne!(exe, next);
    assert_eq!(fs::read(next)?, data);
    assert!(transfer::stage(&c, &m, &g, &paths, &Arc::new(AtomicBool::new(true)), |_| {}).is_err());
    file(&paths.root.join("unrelated.txt"), b"do not delete")?;
    assert!(storage::validate_removal(&db, &g).is_err());
    db.detach(&id)?;
    assert!(db.game(&id)?["exe"].is_null());
    assert!(exe.is_file());
    Ok(())
}
#[test]
fn resume_response_must_match_the_entire_remaining_range() -> Result<()> {
    let listener = std::net::TcpListener::bind("127.0.0.1:0")?;
    let url = format!("http://{}/game", listener.local_addr()?);
    let server = std::thread::spawn(move || {
        use std::io::{Read, Write};
        let (mut stream, _) = listener.accept().unwrap();
        let mut buf = [0; 2048];
        let n = stream.read(&mut buf).unwrap();
        assert!(String::from_utf8_lossy(&buf[..n])
            .to_lowercase()
            .contains("range: bytes=4-"));
        stream.write_all(b"HTTP/1.1 206 Partial Content\r\nContent-Range: bytes 4-7/8\r\nContent-Length: 4\r\nConnection: close\r\n\r\nefgh").unwrap();
    });
    let c = reqwest::blocking::Client::builder()
        .no_proxy()
        .timeout(Duration::from_secs(3))
        .build()?;
    let r = c.get(url).header("Range", "bytes=4-").send()?;
    assert!(transfer::range_ok(&r, 4, 8));
    assert!(!transfer::range_ok(&r, 3, 8));
    server.join().unwrap();
    Ok(())
}

#[test]
fn uninstall_never_infers_a_root_from_external_or_shared_files() -> Result<()> {
    let (tmp, mut lib) = fixture()?;
    let root = tmp.path().join("LunaPort-wuwa");
    let exe = root.join("3.8.0-1234567890abcdef/Wuthering Waves.exe");
    file(&exe, b"external")?;
    let mut g = json!({"id":"wuwa","exe":exe,"local":"3.8.0","direct":true});
    assert!(storage::validate_removal(&lib, &g).is_err());
    g["directRoot"] = json!(root);
    assert_eq!(storage::validate_removal(&lib, &g)?, root);
    lib.data["items"]["wuwa-global"]["exe"] = json!(exe);
    assert!(storage::validate_removal(&lib, &g).is_err());
    assert_eq!(fs::read(exe)?, b"external");
    Ok(())
}
#[test]
fn scopes_and_announcement_domains_are_isolated() -> Result<()> {
    let p = net::normalize(
        &json!({"launcher":{"mode":"custom","address":"127.0.0.1:10808"},"global":{"mode":"system"}}),
    )?;
    assert_eq!(p["launcher"]["address"], "http://127.0.0.1:10808");
    assert_eq!(p["cn"]["mode"], "direct");
    assert_eq!(p["global"]["mode"], "system");
    assert!(
        net::normalize(&json!({"cn":{"mode":"custom","address":"http://user:pass@host:80"}}))
            .is_err()
    );
    let url = "https://mc.kurogames.com/main/news/detail/123";
    assert!(net::post_allowed(def("wuwa").unwrap(), url));
    assert!(!net::post_allowed(def("wuwa-global").unwrap(), url));
    assert!(!net::post_allowed(
        def("genshin").unwrap(),
        "https://mihoyo.com.example.org/test"
    ));
    assert!(!net::trusted(&net::https(
        "https://github.com.example.org"
    )?));
    Ok(())
}
#[test]
#[ignore = "reads a disposable copy of the current user's 1.0 library"]
fn local_upgrade() -> Result<()> {
    let tmp = tempfile::tempdir()?;
    let bytes = fs::read(profile()?.join("library.json"))?;
    fs::write(tmp.path().join("library.json"), &bytes)?;
    let mut db = Library::open(tmp.path().to_owned(), false)?;
    db.found = catalog::scan();
    let old = db.snapshot()?;
    db.edit(|_| {})?;
    let mut next = Library::open(tmp.path().to_owned(), false)?;
    next.found = db.found;
    assert_eq!(old, next.snapshot()?);
    assert_eq!(fs::read(profile()?.join("library.json"))?, bytes);
    Ok(())
}
#[test]
#[ignore = "queries official manifests and news, verifies a small sample in memory"]
fn official_services() -> Result<()> {
    for id in ["wuwa", "wuwa-global", "genshin", "genshin-global"] {
        let g = def(id).unwrap();
        let proxy = std::env::var("LUNAPORT_TEST_GLOBAL_PROXY")
            .ok()
            .filter(|_| g["region"] == "global")
            .map(|address| json!({"mode":"custom","address":address}))
            .unwrap_or_default();
        let c = net::client(&proxy, false)?;
        let feed = net::feed(&c, g, "zh")?;
        ensure!(!array(&feed["posts"]).is_empty(), "no posts for {id}");
        println!("{id}: news OK");
        let p = if g["indexUrl"].is_string() {
            plans::waves(&c, g, &Stop::default())?
        } else {
            plans::sophon(&c, g, &Stop::default())?
        };
        println!("{id}: {} files {}", p.files.len(), p.version);
        let sample = p
            .files
            .iter()
            .filter(|f| f.size < 65536)
            .min_by_key(|f| f.size)
            .context("missing small sample")?;
        let raw = match &sample.source {
            plans::Source::Chunks(cdn, chunks) => {
                let mut data = Vec::new();
                for block in chunks {
                    data.extend(plans::payload(&c, cdn, block)?);
                }
                data
            }
            plans::Source::File(url) => net::bytes(&c, url.as_str(), sample.size, 20)?,
        };
        assert_eq!(raw.len() as u64, sample.size);
        assert_eq!(plans::md5(&raw), sample.hash);
        println!("{id}: verified {} bytes", raw.len());
    }
    Ok(())
}

#[test]
fn profile_follows_account_not_binary() -> Result<()> {
    if let Some(roaming) = std::env::var_os("LUNAPORT_MOVE_TEST") {
        let home = profile()?;
        ensure!(home == PathBuf::from(roaming).join("LunaPort") && home.join("fixture").exists());
        let mut db = Library::open(home, false)?;
        if std::env::current_exe()?.ends_with("first.exe") {
            db.add("wuwa")?;
            db.edit(|d| {
                d["activity"]["wuwa"]["launches"] = json!([now()]);
                d["proxies"]["global"] = json!({"mode":"system"});
                d["lang"] = json!("en");
            })?;
        } else {
            assert_eq!(db.ids(), ["wuwa"]);
            assert_eq!(db.game("wuwa")?["plays"], 1);
            assert_eq!(db.proxy("global")?["mode"], "system");
            assert_eq!(db.data["lang"], "en");
        }
        return Ok(());
    }
    let tmp = tempfile::tempdir()?;
    let roaming = tmp.path().join("AppData/Roaming");
    file(&roaming.join("LunaPort/fixture"), b"")?;
    for (dir, name) in [("下载", "first.exe"), ("另一个 目录", "renamed.exe")] {
        let cwd = tmp.path().join(dir);
        fs::create_dir(&cwd)?;
        let exe = cwd.join(name);
        fs::copy(std::env::current_exe()?, &exe)?;
        let child = std::process::Command::new(exe)
            .current_dir(&cwd)
            .env("APPDATA", &roaming)
            .env("LUNAPORT_MOVE_TEST", &roaming)
            .args([
                "--exact",
                "tests::profile_follows_account_not_binary",
                "--nocapture",
            ])
            .output()?;
        ensure!(child.status.success(), "{child:?}");
        assert_eq!(fs::read_dir(cwd)?.count(), 1);
        assert!(roaming.join("LunaPort/library.json").is_file());
    }
    Ok(())
}

#[test]
fn embedded_icon_helper_reads_png() -> Result<()> {
    assert!(launch::icon(&std::env::current_exe()?)?.starts_with("data:image/png;base64,iVBOR"));
    Ok(())
}

#[test]
fn updater_restarts_and_rolls_back_in_isolation() -> Result<()> {
    use std::os::windows::process::CommandExt;
    use std::process::Command;
    let root = tempfile::tempdir()?;
    let csc = PathBuf::from(std::env::var_os("SystemRoot").unwrap())
        .join("Microsoft.NET/Framework64/v4.0.30319/csc.exe");
    let stub = root.path().join("fixture.cs");
    fs::write(
        &stub,
        r#"
using System.IO;
class Fixture {
    static int Main(string[] args) {
        if (args.Length > 0) {
            for (int i=0; i<400; i++) {
                if (File.Exists(args[0])) return 0;
                System.Threading.Thread.Sleep(25);
            }
            return 1;
        }
        #if NEW
        File.WriteAllText("started", "new");
        return File.Exists("fail") ? 1 : 0;
        #else
        File.WriteAllText("restored", "old");
        return 0;
        #endif
    }
}"#,
    )?;
    let helper = root.path().join("Updater.exe");
    fs::write(&helper, release::UPDATER)?;
    for name in ["OLD", "NEW"] {
        let out = Command::new(&csc)
            .current_dir(root.path())
            .args([
                "/nologo",
                "/target:winexe",
                &format!("/define:{name}"),
                &format!("/out:{name}.exe"),
                "fixture.cs",
            ])
            .creation_flags(0x08000000)
            .output()?;
        ensure!(out.status.success(), "{out:?}");
    }
    for fail in [false, true] {
        let dir = root.path().join(if fail { "回滚" } else { "更新 测试" });
        let stage = dir.join(".lunaport-test");
        fs::create_dir_all(&stage)?;
        let current = dir.join("renamed.exe");
        let next = stage.join("LunaPort-1.2.0-x64.exe");
        fs::copy(root.path().join("OLD.exe"), &current)?;
        fs::copy(root.path().join("NEW.exe"), &next)?;
        if fail {
            fs::write(dir.join("fail"), b"")?;
        }
        let hash = transfer::hash_file(&next, false, &Stop::default())?;
        let mut old = Command::new(&current)
            .current_dir(&dir)
            .arg(stage.join("ready"))
            .spawn()?;
        let result = Command::new(&helper)
            .current_dir(&dir)
            .arg(&current)
            .arg(&next)
            .arg(hash)
            .arg(old.id().to_string())
            .status()?;
        assert!(old.wait()?.success());
        assert_eq!(result.code(), Some(if fail { 7 } else { 0 }));
        assert!(dir.join("started").is_file());
        if fail {
            for _ in 0..100 {
                if dir.join("restored").is_file() {
                    break;
                }
                std::thread::sleep(Duration::from_millis(25));
            }
            assert!(dir.join("restored").is_file());
        } else {
            assert!(!stage.exists());
        }
        let expected = root.path().join(if fail { "OLD.exe" } else { "NEW.exe" });
        assert_eq!(fs::read(current)?, fs::read(expected)?);
    }
    Ok(())
}
