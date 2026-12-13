use crate::*;
use crate::{
    plans::{self, Plan, Resource, Source},
    storage::{self, Paths},
};
use fs::{File, OpenOptions};
use reqwest::blocking::Client;
use sha2::{Digest, Sha256};
use std::io::{Read, Seek, SeekFrom, Write};

pub fn hash_file(p: &Path, md5: bool, stop: &Stop) -> Result<String> {
    let mut file = File::open(p)?;
    let mut buf = vec![0; 256 * 1024];
    let mut sha = Sha256::new();
    let mut m = md5::Md5::new();
    loop {
        running(stop)?;
        let n = file.read(&mut buf)?;
        if n == 0 {
            break;
        }
        if md5 {
            m.update(&buf[..n])
        } else {
            sha.update(&buf[..n])
        }
    }
    Ok(if md5 {
        hex(m.finalize())
    } else {
        hex(sha.finalize())
    })
}
fn matches(p: &Path, f: &Resource, stop: &Stop) -> Result<bool> {
    if !p.metadata().is_ok_and(|m| m.is_file() && m.len() == f.size) {
        return Ok(false);
    }
    Ok(hash_file(p, f.hash.len() == 32, stop)? == f.hash)
}
fn chunk(file: &mut File, b: &plans::Chunk) -> Result<Option<Vec<u8>>> {
    if file.metadata()?.len() < b.offset + b.size {
        return Ok(None);
    }
    let mut bytes = vec![0; b.size as usize];
    file.seek(SeekFrom::Start(b.offset))?;
    file.read_exact(&mut bytes)?;
    Ok((plans::md5(&bytes) == b.hash).then_some(bytes))
}
pub fn range_ok(r: &reqwest::blocking::Response, start: u64, size: u64) -> bool {
    r.status() == 206
        && r.headers()
            .get("content-range")
            .and_then(|h| h.to_str().ok())
            .is_some_and(|v| v == format!("bytes {start}-{}/{size}", size - 1))
}
fn fetch(
    c: &Client,
    f: &Resource,
    part: &Path,
    old: Option<&Path>,
    stop: &Stop,
    tick: &mut impl FnMut(u64),
) -> Result<()> {
    let mut out = OpenOptions::new()
        .create(true)
        .truncate(false)
        .read(true)
        .write(true)
        .open(part)?;
    match &f.source {
        Source::Chunks(cdn, chunks) => {
            let mut source = old.filter(|x| x.is_file()).map(File::open).transpose()?;
            for b in chunks {
                running(stop)?;
                if chunk(&mut out, b)?.is_none() {
                    let data = match source.as_mut().map(|x| chunk(x, b)).transpose()?.flatten() {
                        Some(data) => data,
                        None => plans::payload(c, cdn, b)?,
                    };
                    running(stop)?;
                    out.seek(SeekFrom::Start(b.offset))?;
                    out.write_all(&data)?;
                }
                tick(b.offset + b.size);
            }
            out.set_len(f.size)?;
        }
        Source::File(url) => {
            let mut n = out.metadata()?.len();
            if n >= f.size {
                n = 0;
            }
            let mut req = c
                .get(url.clone())
                .timeout(Duration::from_secs(3600))
                .header("Accept-Encoding", "identity");
            if n > 0 {
                req = req.header("Range", format!("bytes={n}-"));
            }
            let mut r = req.send().map_err(|e| e.without_url())?;
            if r.status() == 200 {
                n = 0;
            } else {
                ensure!(range_ok(&r, n, f.size), "下载响应异常 {}", r.status())
            }
            out.set_len(n)?;
            out.seek(SeekFrom::Start(n))?;
            let mut buf = vec![0; 128 * 1024];
            loop {
                running(stop)?;
                let len = r.read(&mut buf)?;
                if len == 0 {
                    break;
                }
                n += len as u64;
                ensure!(n <= f.size, "文件超出清单大小");
                out.write_all(&buf[..len])?;
                tick(n);
            }
            ensure!(n == f.size, "下载中断，请续传");
        }
    }
    Ok(())
}
fn publish(part: &Path, dest: &Path, f: &Resource, stop: &Stop) -> Result<()> {
    running(stop)?;
    match fs::rename(part, dest) {
        Ok(()) => return Ok(()),
        Err(e) if e.raw_os_error() == Some(17) => (),
        Err(e) => return Err(e.into()),
    }
    let mut temp = tempfile::NamedTempFile::new_in(dest.parent().context("游戏路径无效")?)?;
    std::io::copy(&mut File::open(part)?, &mut temp)?;
    ensure!(matches(temp.path(), f, stop)?, "跨盘复制校验失败");
    running(stop)?;
    temp.persist(dest)?;
    fs::remove_file(part)?;
    Ok(())
}
pub fn stage(
    c: &Client,
    plan: &Plan,
    g: &V,
    dirs: &Paths,
    stop: &Stop,
    mut progress: impl FnMut(u64),
) -> Result<PathBuf> {
    if let Some(old) = catalog::version(s(&g["local"])) {
        ensure!(
            catalog::version(&plan.version) >= Some(old),
            "远程版本过旧，拒绝降级"
        )
    }
    running(stop)?;
    storage::prepare(&dirs.root)?;
    storage::prepare(&dirs.cache)?;
    let base = dirs.root.join(&plan.folder);
    storage::prepare(&base)?;
    let mut remaining = 0;
    let mut largest = 0;
    for f in &plan.files {
        running(stop)?;
        if !base
            .join(&f.name)
            .metadata()
            .is_ok_and(|m| m.len() == f.size)
        {
            remaining += f.size;
        }
        largest = largest.max(f.size);
    }
    storage::space(dirs, remaining, largest)?;
    let old = path(&g["exe"]).parent().filter(|_| yes(&g["ready"]));
    let mut previous = Vec::new();
    if let Some(p) = old {
        previous.push(p.to_owned());
    }
    if !yes(&g["direct"]) {
        for d in fs::read_dir(&dirs.root)? {
            let d = d?;
            if d.path() != base
                && plans::checksum(&d.file_name().to_string_lossy(), 64)
                && d.file_type()?.is_dir()
            {
                previous.push(d.path());
            }
        }
    }
    let mut done = 0;
    for f in &plan.files {
        running(stop)?;
        let dest = storage::parent(&base, &f.name)?;
        storage::file_ok(&dest)?;
        if !matches(&dest, f, stop)? {
            let part = dirs.cache.join(&f.hash);
            storage::file_ok(&part)?;
            if !matches(&part, f, stop)? {
                let mut reused = false;
                for dir in &previous {
                    let from = dir.join(&f.name);
                    if !storage::same(&from, &dest) && matches(&from, f, stop)? {
                        fs::copy(&from, &part)?;
                        reused = true;
                        break;
                    }
                }
                if !reused {
                    let src = old.map(|dir| dir.join(&f.name));
                    fetch(c, f, &part, src.as_deref(), stop, &mut |n| {
                        progress(done + n)
                    })?;
                }
                if !matches(&part, f, stop)? {
                    fs::remove_file(&part)?;
                    bail!("资源校验失败 {}", f.name)
                }
            }
            publish(&part, &dest, f, stop)?;
        }
        done += f.size;
        progress(done);
    }
    running(stop)?;
    let exe = base.join(plan.entry.replace('/', "\\"));
    launch::assert_exe(&exe)?;
    Ok(exe)
}
