use crate::storage::{local, same};
use crate::*;
use base64::{engine::general_purpose::STANDARD, Engine};
use std::io::Write;
use std::os::windows::process::CommandExt;
use std::process::Command;
use std::sync::LazyLock;
use windows_sys::Win32::UI::Shell::ShellExecuteW;

pub const ASSIST: &[u8] = include_bytes!(concat!(env!("OUT_DIR"), "/LunaPortLaunchAssist.exe"));
const ICON: &[u8] = include_bytes!(concat!(env!("OUT_DIR"), "/LunaPortIcon.exe"));
pub fn helper(name: &str, bytes: &[u8]) -> Result<tempfile::TempDir> {
    let dir = tempfile::Builder::new().prefix("LunaPort-").tempdir()?;
    let mut f = fs::File::create_new(dir.path().join(name))?;
    f.write_all(bytes)?;
    f.sync_all()?;
    Ok(dir)
}
pub fn icon(exe: &Path) -> Result<String> {
    static ICONS: LazyLock<Mutex<HashMap<PathBuf, String>>> = LazyLock::new(Default::default);
    assert_exe(exe)?;
    if let Some(hit) = ICONS.lock().get(exe) {
        return Ok(hit.clone());
    }
    let dir = helper("LunaPortIcon.exe", ICON)?;
    let out = Command::new(dir.path().join("LunaPortIcon.exe"))
        .creation_flags(0x08000000)
        .arg(exe)
        .output()?;
    ensure!(
        out.status.success() && out.stdout.starts_with(b"\x89PNG"),
        "图标读取失败"
    );
    let data = format!("data:image/png;base64,{}", STANDARD.encode(out.stdout));
    ICONS.lock().insert(exe.to_owned(), data.clone());
    Ok(data)
}
pub fn assert_exe(p: &Path) -> Result<()> {
    ensure!(
        local(p) && p.extension().is_some_and(|x| x.eq_ignore_ascii_case("exe")) && p.is_file(),
        "请选择有效的本地 EXE"
    );
    Ok(())
}
pub fn open(file: &str, args: &str, cwd: Option<&Path>) -> Result<()> {
    ensure!(!file.contains('\0'), "无效路径");
    let file = wide(file);
    let params = wide(args);
    let dir = cwd.map(|p| wide(p.as_os_str()));
    let rc = unsafe {
        ShellExecuteW(
            std::ptr::null_mut(),
            std::ptr::null(),
            file.as_ptr(),
            params.as_ptr(),
            dir.as_ref().map_or(std::ptr::null(), |v| v.as_ptr()),
            1,
        )
    } as isize;
    ensure!(rc > 32, "启动失败，请检查路径和 Windows 权限（{rc}）");
    Ok(())
}
fn basename(p: &Path) -> String {
    p.file_name()
        .unwrap_or_default()
        .to_string_lossy()
        .to_lowercase()
}
pub fn target(g: &V) -> Option<PathBuf> {
    if g["source"].is_string() {
        return None;
    }
    let exe = path(&g["exe"]);
    let mut l = path(&g["launcher"]);
    if g["id"] == "endfield" {
        return (basename(l) == "launcher.exe"
            && l.is_file()
            && exe.is_file()
            && same(exe, &l.parent()?.join(r"games\Endfield Game\Endfield.exe")))
        .then(|| l.to_owned());
    }
    if g["id"] != "nte" {
        return None;
    }
    if l.as_os_str().is_empty() {
        l = exe;
    }
    let root = l.parent()?;
    let client = root.join(r"Client\WindowsNoEditor\HT\Binaries\Win64\HTGame.exe");
    (basename(l) == "ntelauncher.exe"
        && l.is_file()
        && client.is_file()
        && root.join(r"NTELauncher\NTEGame.exe").is_file()
        && (exe.as_os_str().is_empty() || same(exe, l) || same(exe, &client)))
    .then(|| l.to_owned())
}
pub struct Launch {
    pub exe: PathBuf,
    pub args: String,
    pub cwd: Option<PathBuf>,
    pub official: bool,
}
fn entry(p: &Path, args: &str) -> Launch {
    Launch {
        exe: p.to_owned(),
        args: args.into(),
        cwd: None,
        official: false,
    }
}
pub fn official(g: &V) -> Option<Launch> {
    if g["source"].is_string() {
        return None;
    }
    let exe = path(&g["exe"]);
    let name = basename(exe);
    let launcher = path(&g["launcher"]);
    let mut plan = match (s(&g["id"]), name.as_str()) {
        ("silver", _) => {
            // The CN client is normally spawned with launcher-provided options.
            // Let the installed launcher supply them, never replay a game command line.
            let file = if name == "launcher.exe" {
                exe
            } else {
                launcher
            };
            entry(file, "")
        }
        ("nte", "" | "htgame.exe" | "ntelauncher.exe")
        | ("endfield", "endfield.exe" | "launcher.exe") => {
            let (expect, args) = if g["id"] == "nte" {
                ("ntelauncher.exe", "")
            } else {
                ("launcher.exe", "--game=Endfield --reason=4")
            };
            let file = if name == expect {
                exe
            } else if basename(launcher) == expect {
                launcher
            } else {
                Path::new("")
            };
            entry(file, args)
        }
        ("calabiyau", "calabiyau.exe") => {
            let dir = exe.parent()?;
            if basename(dir) == "calabiyaugame" {
                entry(&dir.parent()?.parent()?.join("CalabiYau.exe"), "")
            } else {
                entry(exe, "")
            }
        }
        _ => return None,
    };
    plan.official = true;
    Some(plan)
}
fn metadata(p: &Path) -> Result<V> {
    if !p.is_file() {
        return Ok(V::Null);
    }
    let text = fs::read_to_string(p)?;
    serde_json::from_str(text.trim_start_matches('\u{feff}'))
        .context("鸣潮资源记录损坏，请校验修复游戏")
}
fn quality(root: &Path) -> Result<String> {
    let common = metadata(&root.join("launcherDownloadConfig/common.json"))?;
    let bundles = metadata(&root.join("launcherDownloadConfig.json"))?;
    let mut choices = Vec::new();
    for tier in ["HD", "UHD", "SD"] {
        let dir = root.join("Client/Content").join(tier);
        if !fs::read_dir(dir).into_iter().flatten().flatten().any(|e| {
            e.path().is_file()
                && e.path()
                    .extension()
                    .is_some_and(|ext| ext.eq_ignore_ascii_case("pak"))
        }) {
            continue;
        }
        let name = tier.to_lowercase();
        let data = metadata(&root.join(format!("launcherDownloadConfig/{name}.json")))?;
        let tag = data["version"]
            .as_str()
            .or(bundles["bundles"][tier]["version"].as_str());
        if common["version"].is_string() && tag.is_some() && tag != common["version"].as_str() {
            continue;
        }
        choices.push((tag.and_then(catalog::version), name));
    }
    choices.sort_by_key(|item| std::cmp::Reverse(item.0));
    choices
        .into_iter()
        .next()
        .map(|x| x.1)
        .context("找不到与鸣潮当前版本匹配的资源包，请校验修复游戏")
}
pub fn installed(exe: &Path) -> Result<Option<String>> {
    let Some(root) = exe.parent() else {
        return Ok(None);
    };
    let name = "Client/Binaries/Win64/Client-Win64-Shipping.exe";
    let p = root.join(name);
    if !exe.is_file() || !p.is_file() {
        return Ok(None);
    }
    let size = p.metadata()?.len();
    let mut candidates = Vec::new();
    for e in fs::read_dir(root.join("launcherDownload/common"))
        .into_iter()
        .flatten()
        .flatten()
    {
        let tag = e.file_name().to_string_lossy().to_string();
        if catalog::version(&tag).is_none() {
            continue;
        }
        let data = metadata(&e.path().join("OriginResource.json"))?;
        if let Some(f) = array(&data["resource"])
            .iter()
            .find(|f| f["dest"] == name && f["size"] == size)
        {
            candidates.push((tag, s(&f["md5"]).to_string()))
        }
    }
    if candidates.is_empty() {
        return Ok(None);
    }
    let hash = transfer::hash_file(&p, true, &Stop::default())?;
    candidates.retain(|x| x.1 == hash);
    Ok((candidates.len() == 1).then(|| candidates.remove(0).0))
}
pub fn plan(g: &V, manual: bool) -> Result<Launch> {
    let exe = path(&g["exe"]);
    let l = path(&g["launcher"]);
    if manual {
        let mut p = entry(l, "");
        p.official = true;
        return Ok(p);
    }
    if let Some(p) = official(g) {
        ensure!(p.exe.is_file(), "请在游戏设置中定位对应的官方启动器");
        return Ok(p);
    }
    if g["source"].is_string() {
        return Ok(entry(exe, ""));
    }
    let name = basename(exe);
    match (s(&g["id"]), name.as_str()) {
        ("azur", "azurpromilia.exe") => Ok(entry(exe, "-dx11 -start=azurpromilia_launcher")),
        ("yysls", "yysls.exe") => Ok(entry(exe, "--launch-type=launcher")),
        ("wuwa" | "wuwa-global", _) => {
            ensure!(
                name == "wuthering waves.exe",
                "请在游戏设置中定位鸣潮根目录的 Wuthering Waves.exe"
            );
            Ok(entry(
                exe,
                &format!("-krqlv={}", quality(exe.parent().context("目录无效")?)?),
            ))
        }
        ("nikki", "xstarter.exe" | "launcher.exe" | "x6game-win64-shipping.exe") => {
            let depth = match name.as_str() {
                "launcher.exe" => 1,
                "xstarter.exe" => 2,
                _ => 5,
            };
            let alt = if depth == 5 && basename(l) == "launcher.exe" {
                l.parent()
            } else {
                None
            };
            for root in exe.ancestors().nth(depth).into_iter().chain(alt) {
                if root.join("launcher.exe").is_file() {
                    if let Some(x) = catalog::versioned(root, "xstarter.exe") {
                        let mut p = entry(&x, "-skiplauncher");
                        p.cwd = Some(root.to_owned());
                        return Ok(p);
                    }
                }
            }
            bail!("未找到无限暖暖的 xstarter.exe，请定位官方 launcher.exe")
        }
        _ => Ok(entry(exe, "")),
    }
}
pub fn start(g: &V, manual: bool) -> Result<V> {
    let mut plan = plan(g, manual)?;
    let assist = !manual && yes(&g["assist"]) && yes(&g["canAssist"]);
    if assist {
        plan.exe = target(g).context("请检查国服安装目录")?;
    }
    assert_exe(&plan.exe)?;
    open(
        &plan.exe.to_string_lossy(),
        &plan.args,
        plan.cwd.as_deref().or_else(|| plan.exe.parent()),
    )?;
    if assist {
        let name = "LunaPortLaunchAssist.exe";
        let dir = helper(name, ASSIST)?;
        let mut child = Command::new(dir.path().join(name))
            .arg(&plan.exe)
            .arg(std::process::id().to_string())
            .arg(s(&g["id"]))
            .creation_flags(0x08000000)
            .spawn()?;
        let begin = std::time::Instant::now();
        let code = loop {
            if let Some(exit) = child.try_wait()? {
                break exit.code();
            }
            if begin.elapsed() > Duration::from_secs(90) {
                let _ = child.kill();
                let _ = child.wait();
                break Some(5);
            }
            std::thread::sleep(Duration::from_millis(120));
        };
        let status = match code {
            Some(0) => return Ok(V::Null),
            Some(2) => "manual",
            Some(3) => "running",
            Some(4) => "cancelled",
            Some(5) => "timeout",
            _ => bail!("托管启动未完成，请查看官方启动器"),
        };
        return Ok(json!({"assistStatus":status}));
    }
    Ok(if plan.official { json!(true) } else { V::Null })
}
