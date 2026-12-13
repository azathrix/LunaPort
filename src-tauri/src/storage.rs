use crate::plans::checksum;
use crate::*;
use std::os::windows::fs::MetadataExt;
use windows_sys::Win32::Storage::FileSystem::GetDiskFreeSpaceExW;

pub fn relative(name: &str) -> Result<()> {
    for part in name.split('/') {
        let stem = part
            .split('.')
            .next()
            .unwrap_or("")
            .trim_end()
            .to_ascii_uppercase();
        let reserved = matches!(stem.as_str(), "CON" | "PRN" | "AUX" | "NUL")
            || (stem.len() == 4
                && (stem.starts_with("COM") || stem.starts_with("LPT"))
                && stem.as_bytes()[3].is_ascii_digit());
        ensure!(
            !part.is_empty()
                && !reserved
                && !part.ends_with([' ', '.'])
                && !part.chars().any(|c| c < ' ' || "\\<>:\"|?*".contains(c)),
            "清单路径不安全"
        );
    }
    Ok(())
}
pub fn local(p: &Path) -> bool {
    let raw = p.as_os_str().to_string_lossy();
    let b = raw.as_bytes();
    b.len() >= 3
        && b[0].is_ascii_alphabetic()
        && &b[1..3] == b":\\"
        && !raw[2..].contains([':', '\0'])
        && !raw.split(['\\', '/']).any(|x| x == "..")
}
fn normalized(p: &Path) -> PathBuf {
    PathBuf::from(
        p.to_string_lossy()
            .trim_start_matches(r"\\?\")
            .replace('/', "\\")
            .to_lowercase(),
    )
}
pub fn same(a: &Path, b: &Path) -> bool {
    normalized(a) == normalized(b)
}
fn contains(a: &Path, b: &Path) -> bool {
    !b.as_os_str().is_empty() && normalized(b).starts_with(normalized(a))
}
fn disjoint(a: &Path, b: &Path) -> bool {
    !contains(a, b) && !contains(b, a)
}
fn hexdir(p: &str) -> bool {
    checksum(p, 64)
}
fn directdir(p: &str) -> bool {
    p.rsplit_once('-')
        .is_some_and(|(v, k)| catalog::version(v).is_some() && checksum(k, 16))
}
pub fn valid_id(id: &str) -> bool {
    !id.is_empty()
        && id
            .bytes()
            .all(|b| b.is_ascii_lowercase() || b.is_ascii_digit() || b == b'-')
}
pub fn managed(home: &Path, g: &V) -> Option<PathBuf> {
    let id = s(&g["id"]);
    let exe = path(&g["exe"]);
    let version = s(&g["local"]);
    if !valid_id(id) || version.is_empty() || !local(exe) {
        return None;
    }
    let direct = g["directRoot"].is_string();
    let legacy = home.join("packages").join(id);
    let root = if direct {
        if !yes(&g["direct"]) {
            return None;
        }
        path(&g["directRoot"]).to_owned()
    } else {
        if s(&g["source"]).is_empty()
            || (yes(&g["custom"])
                && !id.strip_prefix("local-").is_some_and(|suffix| {
                    !suffix.is_empty() && suffix.bytes().all(|b| b.is_ascii_hexdigit() || b == b'-')
                }))
            || (!yes(&g["custom"]) && (!g["packageRoot"].is_string() || yes(&g["direct"])))
        {
            return None;
        }
        g["packageRoot"]
            .as_str()
            .map(PathBuf::from)
            .unwrap_or_else(|| legacy.clone())
    };
    if !local(&root)
        || ((direct || root != legacy) && root.file_name()?.to_str()? != format!("LunaPort-{id}"))
    {
        return None;
    }
    let mut rest = exe.strip_prefix(&root).ok()?.components();
    let folder = rest.next()?.as_os_str().to_str()?;
    rest.next()?;
    if direct {
        if !directdir(folder) || !folder.starts_with(&format!("{version}-")) {
            return None;
        }
    } else if !hexdir(folder) {
        return None;
    }
    Some(root)
}
fn real_dir(p: &Path) -> Result<()> {
    let m = fs::symlink_metadata(p)?;
    ensure!(
        m.is_dir() && m.file_attributes() & 0x400 == 0 && same(p, &p.canonicalize()?),
        "安装目录不能是链接"
    );
    Ok(())
}
pub fn validate_removal(lib: &Library, g: &V) -> Result<PathBuf> {
    let root = managed(&lib.home, g).context("无法安全卸载")?;
    real_dir(&root)?;
    ensure!(
        path(&g["exe"]).is_file() && contains(&root, &path(&g["exe"]).canonicalize()?),
        "请检查游戏路径"
    );
    let check = |p: &Path| -> Result<()> {
        ensure!(
            !contains(&root, p) && (!p.exists() || !contains(&root, &p.canonicalize()?)),
            "安装目录包含共用文件，停止卸载"
        );
        Ok(())
    };
    check(&lib.home)?;
    check(&std::env::current_exe()?)?;
    check(path(&g["originalExe"]))?;
    for (id, v) in lib.data["items"].as_object().context("游戏库异常")? {
        for k in ["launcher", "bg", "iconPath"] {
            check(path(&v[k]))?;
        }
        if id != s(&g["id"]) {
            for k in ["exe", "originalExe", "directRoot", "packageRoot"] {
                check(path(&v[k]))?;
            }
        }
    }
    for x in lib.found.as_object().into_iter().flat_map(|x| x.values()) {
        check(path(&x["exe"]))?;
        check(path(&x["launcher"]))?;
    }
    for entry in fs::read_dir(&root)? {
        let e = entry?;
        real_dir(&e.path())?;
        let name = e.file_name();
        let name = name.to_str().context("无法识别的目录")?;
        ensure!(
            if g["directRoot"].is_string() {
                name == ".parts" || directdir(name)
            } else {
                hexdir(name.strip_suffix(".partial").unwrap_or(name))
            },
            "安装目录含其他内容，停止卸载"
        );
    }
    Ok(root)
}
#[derive(Clone)]
pub struct Paths {
    pub root: PathBuf,
    pub cache: PathBuf,
}
pub fn paths(lib: &Library, g: &V) -> Result<Paths> {
    let id = s(&g["id"]);
    ensure!(valid_id(id), "无效游戏 ID");
    let legacy = lib.home.join("packages").join(id);
    let folder = format!("LunaPort-{id}");
    let root = if let Some(old) = g["directRoot"].as_str().or(g["packageRoot"].as_str()) {
        PathBuf::from(old)
    } else if g["source"].is_string() && legacy.exists() {
        legacy.clone()
    } else {
        lib.directory("gamesDir").join(&folder)
    };
    let cache = lib.directory("cacheDir").join(&folder);
    ensure!(
        local(&root)
            && local(&cache)
            && (root == legacy || root.file_name().is_some_and(|n| n == folder.as_str()))
            && disjoint(&root, &cache),
        "请检查游戏和缓存目录，目录不能重叠"
    );
    if yes(&g["ready"]) && g["directRoot"].is_null() && g["packageRoot"].is_null() && root != legacy
    {
        let old = path(&g["exe"]).parent().context("安装路径异常")?;
        ensure!(
            disjoint(&root, old) && disjoint(&cache, old),
            "安装或缓存位置与原游戏冲突，请在设置中更改"
        );
    }
    Ok(Paths { root, cache })
}
pub fn prepare(p: &Path) -> Result<()> {
    fs::create_dir_all(p)?;
    real_dir(p)
}
pub fn parent(root: &Path, name: &str) -> Result<PathBuf> {
    relative(name)?;
    let dest = root.join(name.replace('/', "\\"));
    let mut p = root.to_owned();
    for component in name.split('/').take(name.split('/').count() - 1) {
        p.push(component);
        prepare(&p)?;
    }
    Ok(dest)
}
pub fn file_ok(p: &Path) -> Result<()> {
    match fs::symlink_metadata(p) {
        Ok(m) => {
            ensure!(
                m.is_file() && m.file_attributes() & 0x400 == 0,
                "文件路径异常"
            );
            let f = fs::File::open(p)?;
            use std::os::windows::io::AsRawHandle;
            use windows_sys::Win32::Storage::FileSystem::{
                GetFileInformationByHandle, BY_HANDLE_FILE_INFORMATION,
            };
            let mut info = BY_HANDLE_FILE_INFORMATION::default();
            ensure!(
                unsafe { GetFileInformationByHandle(f.as_raw_handle(), &mut info) } != 0
                    && info.nNumberOfLinks == 1,
                "缓存文件有硬链接"
            );
        }
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => (),
        Err(e) => return Err(e.into()),
    }
    Ok(())
}
fn free(p: &Path) -> Result<u64> {
    let mut bytes = 0;
    let name = wide(p.as_os_str());
    ensure!(
        unsafe {
            GetDiskFreeSpaceExW(
                name.as_ptr(),
                &mut bytes,
                std::ptr::null_mut(),
                std::ptr::null_mut(),
            )
        } != 0,
        "无法查询磁盘空间"
    );
    Ok(bytes)
}
pub fn space(dirs: &Paths, remaining: u64, largest: u64) -> Result<()> {
    let same =
        normalized(&dirs.root).components().next() == normalized(&dirs.cache).components().next();
    for (p, need, label) in [
        (&dirs.root, remaining, "安装"),
        (&dirs.cache, if same { 0 } else { largest }, "缓存"),
    ] {
        let avail = free(p)?;
        ensure!(
            avail >= need,
            "{}盘空间不足，还差 {:.2} GiB，请在设置中更改目录",
            label,
            (need - avail) as f64 / 1073741824.
        );
    }
    Ok(())
}
