use crate::*;
use sha2::{Digest, Sha256};
use std::io::Write;

// Only accept a catalog key. The WebView cannot supply a URL or filesystem path.
fn source(id: &str, key: &str) -> Result<(&'static str, &'static str)> {
    ensure!(
        matches!(key, "icon" | "art" | "backupIcon" | "backupArt"),
        "未知素材"
    );
    let game = catalog::def(id).context("未知游戏")?;
    let url = game["visual"][key].as_str().context("未配置素材")?;
    net::https(url)?;
    Ok((s(&game["region"]), url))
}

const TYPES: [&str; 4] = ["png", "jpg", "webp", "ico"];
fn format(data: &[u8]) -> Result<&'static str> {
    if data.starts_with(b"\x89PNG\r\n\x1a\n") {
        Ok("png")
    } else if data.starts_with(b"\xff\xd8\xff") {
        Ok("jpg")
    } else if data.starts_with(b"RIFF") && data.get(8..12) == Some(b"WEBP") {
        Ok("webp")
    } else if data.starts_with(b"\x00\x00\x01\x00") {
        Ok("ico")
    } else {
        bail!("服务器未返回有效图片")
    }
}

fn cached(
    dir: &Path,
    url: &str,
    refresh: bool,
    fetch: impl FnOnce() -> Result<Vec<u8>>,
) -> Result<PathBuf> {
    let key = hex(Sha256::digest(url));
    let base = dir.join(key);
    if !refresh {
        for ext in TYPES {
            let p = base.with_extension(ext);
            if p.is_file() {
                storage::file_ok(&p)?;
                return Ok(p);
            }
        }
    }
    let bytes = fetch()?;
    let dest = base.with_extension(format(&bytes)?);
    let mut temp = tempfile::NamedTempFile::new_in(dir)?;
    temp.write_all(&bytes)?;
    temp.persist(&dest)?;
    Ok(dest)
}

pub fn resolve(app: &App, shared: &Shared, a: &V) -> Result<V> {
    let id = s(&a["id"]);
    let key = s(&a["key"]);
    let (region, url) = source(id, key)?;
    let (dir, proxy) = {
        let db = shared.lock();
        ensure!(yes(&db.data["art"]), "在线素材已关闭");
        let local = if db.test {
            db.home.clone()
        } else {
            local_profile()?
        };
        (local.join("Artwork"), db.proxy(region)?)
    };
    storage::prepare(&dir)?;
    let file = cached(&dir, url, yes(&a["refresh"]), || {
        let backup = match key {
            "art" => Some("backupArt"),
            "icon" => Some("backupIcon"),
            _ => None,
        };
        let timeout = if backup.is_some_and(|k| source(id, k).is_ok()) {
            4
        } else {
            12
        };
        net::bytes(&net::client(&proxy, false)?, url, 16 << 20, timeout)
    })?;
    app.asset_protocol_scope().allow_file(&file)?;
    Ok(json!(file))
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn only_catalog_images_are_cached_and_reused() -> Result<()> {
        let dir = tempfile::tempdir()?;
        let (region, url) = source("genshin", "icon")?;
        assert_eq!(region, "cn");
        assert_ne!(source("genshin-global", "icon")?.1, url);
        assert!(source("local-123", "art").is_err());
        assert!(source("genshin", "https://example.com/").is_err());
        assert!(cached(dir.path(), url, false, || Ok(b"<html>".to_vec())).is_err());
        let image = include_bytes!("../../site/avatar.png");
        let p = cached(dir.path(), url, false, || Ok(image.to_vec()))?;
        assert_eq!(p.extension().unwrap(), "png");
        assert_eq!(
            p,
            cached(dir.path(), url, false, || panic!("unexpected fetch"))?
        );
        assert!(cached(dir.path(), url, true, || bail!("offline")).is_err());
        assert_eq!(fs::read(p)?, image);
        Ok(())
    }
}
