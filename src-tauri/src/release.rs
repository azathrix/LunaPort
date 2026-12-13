use crate::net::{self, read};
use crate::*;
use regex::Regex;
use reqwest::blocking::Client;
use semver::Version;
use std::io::{Read, Write};
use std::os::windows::process::CommandExt;
use std::process::Command;
use tauri::Emitter;

const RELEASES: &str = "https://github.com/azathrix/LunaPort/releases";
const API: &str = "https://api.github.com/repos/azathrix/LunaPort/releases?per_page=100";
pub const UPDATER: &[u8] = include_bytes!(concat!(env!("OUT_DIR"), "/LunaPortUpdater.exe"));
#[derive(Clone, Debug)]
pub struct Asset {
    pub version: String,
    pub name: String,
    pub url: String,
    pub size: u64,
    pub hash: String,
}
fn name(v: &str) -> String {
    format!("LunaPort-{v}-x64.exe")
}
fn url(v: &str) -> String {
    format!("{RELEASES}/download/v{v}/{}", name(v))
}
fn checked(v: &str, size: u64, digest: &str) -> Result<Asset> {
    let hash = digest
        .strip_prefix("sha256:")
        .context("Invalid GitHub asset")?;
    ensure!(
        plans::checksum(hash, 64) && size > 0 && size <= 512 << 20,
        "Invalid GitHub asset"
    );
    Ok(Asset {
        version: v.into(),
        name: name(v),
        url: url(v),
        size,
        hash: hash.into(),
    })
}
fn select<'a>(entries: &'a [V], current: &str) -> Option<(&'a V, String)> {
    let current = Version::parse(current).ok()?;
    let valid = Regex::new(r"^v[0-9]{1,9}\.[0-9]{1,9}\.[0-9]{1,9}(-rc\.[0-9]{1,9})?$").ok()?;
    entries
        .iter()
        .filter_map(|x| {
            let tag = s(&x["tag_name"]);
            if yes(&x["draft"]) || !valid.is_match(tag) {
                return None;
            }
            let v = Version::parse(&tag[1..]).ok()?;
            if x["prerelease"].as_bool()? == v.pre.is_empty()
                || current.pre.is_empty() && !v.pre.is_empty()
                || v <= current
            {
                return None;
            }
            Some((x, v))
        })
        .max_by(|a, b| a.1.cmp(&b.1))
        .map(|(x, v)| (x, v.to_string()))
}
fn page_rows(html: &str) -> Result<Vec<V>> {
    let re = Regex::new(r#"(?is)<section\b[^>]*\sid="release-(v[^"]+)"[^>]*>(.*?)</section>"#)?;
    let mut rows = vec![];
    for cap in re.captures_iter(html) {
        let tag = &cap[1];
        let header = cap[2]
            .split("<relative-time")
            .next()
            .unwrap_or_default()
            .split("data-test-selector=\"body-content\"")
            .next()
            .unwrap_or_default();
        ensure!(
            header.contains(&format!("href=\"/azathrix/LunaPort/releases/tag/{tag}\"")),
            "Invalid release page"
        );
        rows.push(json!({"tag_name":tag,"prerelease":header.contains("Pre-release</span>"),"draft":header.contains("Draft</span>")}));
    }
    ensure!(!rows.is_empty(), "Invalid release page");
    Ok(rows)
}
fn digest(html: &str, v: &str) -> Result<String> {
    let item = Regex::new(r"(?is)<li\b[^>]*>.*?</li>")?;
    let sha = Regex::new(r">\s*(sha256:[a-f0-9]{64})\s*</span>")?;
    let href = format!(
        "href=\"/azathrix/LunaPort/releases/download/v{v}/{}\"",
        name(v)
    );
    let list = item
        .find_iter(html)
        .filter(|m| m.as_str().contains(&href))
        .filter_map(|m| sha.captures(m.as_str()).map(|x| x[1].to_owned()))
        .collect::<Vec<_>>();
    ensure!(list.len() == 1, "Invalid GitHub asset");
    Ok(list[0].clone())
}
fn page(proxy: &V, current: &str) -> Result<Option<Asset>> {
    let c = net::client(proxy, false)?;
    let html = |url: &str| -> Result<String> {
        let r = c
            .get(url)
            .header("Accept-Language", "en-US")
            .header("Accept", "text/html")
            .send()?;
        Ok(String::from_utf8(read(r, 8 << 20)?)?)
    };
    let mut rows = Vec::new();
    for i in 1..=10 {
        let body = html(&if i == 1 {
            RELEASES.to_owned()
        } else {
            format!("{RELEASES}?page={i}")
        })?;
        rows.extend(page_rows(&body)?);
        if !body.contains("rel=\"next\"")
            && !body.contains(&format!(
                "href=\"/azathrix/LunaPort/releases?page={}\"",
                i + 1
            ))
        {
            break;
        }
    }
    let Some((_, v)) = select(&rows, current) else {
        return Ok(None);
    };
    let hash = digest(&html(&format!("{RELEASES}/expanded_assets/v{v}"))?, &v)?;
    let head = net::client(proxy, true)?.head(url(&v)).send()?;
    ensure!(head.status() == 200, "GitHub HTTP {}", head.status());
    let size = head
        .headers()
        .get("content-length")
        .context("Size mismatch")?
        .to_str()?
        .parse()?;
    Ok(Some(checked(&v, size, &hash)?))
}
fn api(proxy: &V) -> Result<Option<Asset>> {
    let c = net::client(proxy, false)?;
    let r = c.get(API).send()?;
    if r.status() == 429
        || (r.status() == 403
            && r.headers()
                .get("x-ratelimit-remaining")
                .is_some_and(|x| x == "0"))
    {
        bail!(
            "GitHub rate limit {}",
            r.headers()
                .get("x-ratelimit-reset")
                .and_then(|x| x.to_str().ok())
                .unwrap_or_default()
        )
    }
    ensure!(r.status() == 200, "GitHub HTTP {}", r.status());
    let list: Vec<V> = serde_json::from_slice(&read(r, 16 << 20)?)?;
    let Some((entry, v)) = select(&list, VERSION) else {
        return Ok(None);
    };
    let a = array(&entry["assets"])
        .iter()
        .find(|a| a["name"] == name(&v) && a["state"] == "uploaded")
        .context("Invalid GitHub asset")?;
    ensure!(a["browser_download_url"] == url(&v), "Invalid GitHub asset");
    Ok(Some(checked(
        &v,
        a["size"].as_u64().unwrap_or(0),
        s(&a["digest"]),
    )?))
}
fn download(app: &App, c: &Client, a: &Asset, next: &Path) -> Result<()> {
    let mut file = fs::File::create_new(next)?;
    let mut count = 0;
    let mut percent = None;
    let mut buf = vec![0; 128 * 1024];
    for i in 0..3 {
        let mut req = c
            .get(&a.url)
            .timeout(Duration::from_secs(1800))
            .header("Accept-Encoding", "identity");
        if count > 0 {
            req = req.header("Range", format!("bytes={count}-"))
        }
        let mut r = req.send().map_err(|e| e.without_url())?;
        ensure!(net::trusted(r.url()), "Invalid GitHub asset");
        if count > 0 {
            ensure!(
                transfer::range_ok(&r, count, a.size),
                "Invalid download range"
            )
        } else {
            ensure!(r.status() == 200, "GitHub HTTP {}", r.status())
        }
        let start = count;
        loop {
            let n = match r.read(&mut buf) {
                Ok(0) => break,
                Ok(n) => n,
                Err(_) if count > start && i < 2 => break,
                Err(_) => bail!("Download interrupted"),
            };
            count += n as u64;
            ensure!(count <= a.size, "Size mismatch");
            file.write_all(&buf[..n])?;
            let pct = count * 100 / a.size;
            if percent != Some(pct) {
                percent = Some(pct);
                let _ = app.emit("launcher-progress", pct);
            }
        }
        if count == a.size || count == start {
            break;
        }
    }
    file.sync_all()?;
    drop(file);
    ensure!(
        count == a.size && transfer::hash_file(next, false, &Stop::default())? == a.hash,
        "SHA-256 mismatch"
    );
    Ok(())
}
fn install(app: &App, proxy: &V, a: &Asset, home: &Path) -> Result<()> {
    let exe = std::env::current_exe()?;
    let dir = tempfile::Builder::new()
        .prefix(".lunaport-")
        .tempdir_in(exe.parent().context("Restart unavailable")?)
        .context("EACCES")?;
    let next = dir.path().join(&a.name);
    download(app, &net::client(proxy, true)?, a, &next)?;
    let helper = home.join("LunaPortUpdater.exe");
    let mut tmp = tempfile::NamedTempFile::new_in(home)?;
    tmp.write_all(UPDATER)?;
    tmp.persist(&helper)?;
    let mut child = Command::new(helper)
        .args([exe.as_os_str(), next.as_os_str()])
        .arg(&a.hash)
        .arg(std::process::id().to_string())
        .current_dir(home)
        .creation_flags(0x08000000)
        .spawn()
        .context("Restart unavailable")?;
    for _ in 0..300 {
        if child.try_wait()?.is_some() {
            bail!("Restart unavailable")
        }
        if dir.path().join("ready").is_file() {
            let _ = dir.keep();
            let handle = app.clone();
            std::thread::spawn(move || {
                std::thread::sleep(Duration::from_millis(250));
                handle.exit(0);
            });
            return Ok(());
        }
        std::thread::sleep(Duration::from_millis(100));
    }
    let _ = child.kill();
    let _ = child.wait();
    bail!("Restart unavailable")
}
pub fn run(shared: &Shared, app: &App, download: bool, arg: &V) -> Result<V> {
    let mut db = shared.lock();
    ensure!(!db.updating, "Update in progress");
    let proxy = db.proxy("launcher")?;
    if !download {
        db.updating = true;
        db.candidate = None;
        drop(db);
        let result = page(&proxy, VERSION).or_else(|_| api(&proxy));
        let mut db = shared.lock();
        db.updating = false;
        db.candidate = result?;
        return Ok(json!(db
            .candidate
            .as_ref()
            .map_or("", |x| x.version.as_str())));
    }
    let asset = db
        .candidate
        .clone()
        .filter(|a| arg["version"] == a.version)
        .context("Check again")?;
    ensure!(
        !db.test && db.locked.is_empty() && !db.jobs.keys().any(|id| db.busy(id)),
        "Games busy"
    );
    let home = db.home.clone();
    db.updating = true;
    db.installing = true;
    drop(db);
    let result = install(app, &proxy, &asset, &home);
    if result.is_err() {
        let mut db = shared.lock();
        db.updating = false;
        db.installing = false;
    }
    result.map(|_| json!("restarting"))
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn numeric_channels_and_attachment_identity() -> Result<()> {
        let rows = json!([{"tag_name":"v1.0.0-rc.9","prerelease":true},{"tag_name":"v1.0.0-rc.10","prerelease":true},{"tag_name":"v3.0.0","draft":true,"prerelease":false}]);
        assert_eq!(select(array(&rows), "1.0.0-rc.8").unwrap().1, "1.0.0-rc.10");
        assert!(select(array(&rows), "0.9.9").is_none());
        let html = r#"<section id="release-v1.1.0"><a href="/azathrix/LunaPort/releases/tag/v1.1.0">Title</a><relative-time></relative-time><span>Pre-release</span></section>"#;
        assert_eq!(select(&page_rows(html)?, "1.0.0").unwrap().1, "1.1.0");
        assert!(digest(&format!("<li><a href=\"/azathrix/LunaPort/releases/download/v1.1.0/{}\"></a></li><li><span>sha256:{}</span></li>",name("1.1.0"),"a".repeat(64)),"1.1.0").is_err());
        assert!(checked("1.0.0", 0, "").is_err());
        Ok(())
    }
    #[test]
    #[ignore = "reads the public release and attachment metadata"]
    fn online_page() -> Result<()> {
        let proxy = std::env::var("LUNAPORT_TEST_GITHUB_PROXY")
            .ok()
            .map(|address| json!({"mode":"custom","address":address}))
            .unwrap_or_default();
        let x = page(&proxy, "0.9.9")?.context("no public release")?;
        println!("GitHub {} {} bytes", x.version, x.size);
        ensure!(x.size > 0 && x.hash.len() == 64, "invalid release");
        Ok(())
    }
}
