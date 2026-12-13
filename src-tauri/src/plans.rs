use crate::*;
use crate::{
    catalog::version,
    net::{self, https},
    storage::relative,
};
use prost::Message;
use reqwest::blocking::Client;
use sha2::{Digest, Sha256};
use std::io::Read;
use url::Url;

pub fn md5(b: &[u8]) -> String {
    hex(md5::Md5::digest(b))
}
pub fn checksum(hash: &str, n: usize) -> bool {
    hash.len() == n && hash.bytes().all(|b| matches!(b,b'0'..=b'9'|b'a'..=b'f'))
}
fn number(x: &V) -> Result<u64> {
    x.as_u64()
        .or_else(|| s(x).parse().ok())
        .filter(|n| *n < 1 << 53)
        .context("清单数值无效")
}
#[derive(Clone)]
pub struct Plan {
    pub version: String,
    pub entry: String,
    pub files: Vec<Resource>,
    pub total: u64,
    pub folder: String,
}
#[derive(Clone)]
pub struct Resource {
    pub name: String,
    pub size: u64,
    pub hash: String,
    pub source: Source,
}
#[derive(Clone)]
pub enum Source {
    File(Url),
    Chunks(Arc<V>, Vec<Chunk>),
}
impl Plan {
    pub fn direct(g: &V, tag: String, files: Vec<Resource>) -> Result<Self> {
        let entry = s(&g["entry"]).to_string();
        ensure!(
            version(&tag).is_some() && !entry.is_empty() && files.iter().any(|f| f.name == entry),
            "版本或游戏入口不匹配"
        );
        let mut key = Sha256::new();
        let mut names = HashSet::new();
        let mut total = 0u64;
        for f in &files {
            relative(&f.name)?;
            ensure!(
                names.insert(f.name.to_lowercase()) && checksum(&f.hash, 32) && f.size > 0,
                "资源清单无效"
            );
            total = total
                .checked_add(f.size)
                .filter(|n| *n < 1 << 53)
                .context("容量异常")?;
            key.update(f.name.as_bytes());
            key.update([0]);
            key.update(f.hash.as_bytes());
        }
        let folder = format!("{}-{}", tag, &hex(key.finalize())[..16]);
        Ok(Self {
            version: tag,
            entry,
            files,
            total,
            folder,
        })
    }
}
fn same(cdn: &Url, name: &str) -> Result<Url> {
    let u = cdn.join(name)?;
    ensure!(
        !name.trim().is_empty()
            && cdn.origin() == u.origin()
            && u.username().is_empty()
            && u.password().is_none(),
        "非预期资源来源"
    );
    Ok(u)
}
pub fn custom(c: &Client, url: &str) -> Result<Plan> {
    let u = https(url)?;
    let data = net::bytes(c, url, 8 << 20, 15)?;
    validate(&serde_json::from_slice(&data)?, &u)
}
pub fn validate(v: &V, u: &Url) -> Result<Plan> {
    let tag = s(&v["version"]);
    let entry = s(&v["entry"]);
    let rows = array(&v["files"]);
    ensure!(
        version(tag).is_some() && !rows.is_empty() && rows.len() <= 20000,
        "无效版本或文件列表"
    );
    let mut names = HashSet::new();
    let mut files = Vec::new();
    let mut total = 0u64;
    let mut normalized = Vec::new();
    for f in rows {
        let name = s(&f["path"]);
        relative(name)?;
        let url = same(u, s(&f["url"]))?;
        let hash = s(&f["sha256"]);
        let size = f["size"].as_u64().context("文件大小无效")?;
        ensure!(
            size > 0 && checksum(hash, 64) && names.insert(name.to_lowercase()),
            "文件大小、路径或哈希无效"
        );
        total = total
            .checked_add(size)
            .filter(|n| *n < 1 << 53)
            .context("容量异常")?;
        normalized.push(json!({"path":name,"url":url.as_str(),"size":size,"sha256":hash}));
        files.push(Resource {
            name: name.into(),
            size,
            hash: hash.into(),
            source: Source::File(url),
        });
    }
    ensure!(
        entry.to_lowercase().ends_with(".exe") && files.iter().any(|f| f.name == entry),
        "清单缺少入口 EXE"
    );
    // Match 1.0's JSON.stringify key order so partial installs are reusable.
    let json = json!({"version":tag,"entry":entry,"files":normalized,"total":total});
    let folder = hex(Sha256::digest(serde_json::to_vec(&json)?));
    Ok(Plan {
        version: tag.into(),
        entry: entry.into(),
        files,
        total,
        folder,
    })
}
pub fn waves(c: &Client, g: &V, stop: &Stop) -> Result<Plan> {
    let data = net::get(c, s(&g["indexUrl"]))?;
    let suffix = if g["region"] == "global" {
        ".aki-game.net"
    } else {
        ".aki-game.com"
    };
    let cdn = array(&data["cdnList"])
        .iter()
        .filter_map(|x| https(s(&x["url"])).ok())
        .find(|u| u.host_str().is_some_and(|h| h.ends_with(suffix)))
        .context("无可用的官方资源地址")?;
    let packs = &data["resourcePacks"];
    let tag = s(&packs["common"]["version"]);
    let mut files = vec![];
    for key in array(&data["bundles"]["HD"]["resourcePacks"]) {
        running(stop)?;
        let p = &packs[s(key)];
        let raw = net::bytes(c, same(&cdn, s(&p["indexFile"]))?.as_str(), 16 << 20, 20)?;
        ensure!(
            p["version"] == tag && p["indexFileMd5"] == md5(&raw),
            "鸣潮资源索引不匹配"
        );
        let idx: V = serde_json::from_slice(&raw)?;
        let mut sum = 0u64;
        for f in array(&idx["resource"]) {
            let name = s(&f["dest"]);
            relative(name)?;
            let size = number(&f["size"])?;
            sum = sum.checked_add(size).context("资源容量异常")?;
            let mut url = same(&cdn, s(&p["baseUrl"]))?;
            url.path_segments_mut()
                .map_err(|_| anyhow!("地址无效"))?
                .pop_if_empty()
                .extend(name.split('/'));
            files.push(Resource {
                name: name.into(),
                hash: s(&f["md5"]).into(),
                size,
                source: Source::File(url),
            });
        }
        ensure!(sum == number(&p["size"])?, "鸣潮索引不完整");
    }
    Plan::direct(g, tag.into(), files)
}

#[derive(Clone, PartialEq, Message)]
struct Manifest {
    #[prost(message, repeated, tag = "1")]
    entries: Vec<Entry>,
}
#[derive(Clone, PartialEq, Message)]
struct Entry {
    #[prost(string, tag = "1")]
    path: String,
    #[prost(message, repeated, tag = "2")]
    chunks: Vec<Chunk>,
    #[prost(bool, tag = "3")]
    dir: bool,
    #[prost(uint64, tag = "4")]
    size: u64,
    #[prost(string, tag = "5")]
    hash: String,
}
#[derive(Clone, PartialEq, Message)]
pub struct Chunk {
    #[prost(string, tag = "1")]
    pub name: String,
    #[prost(string, tag = "2")]
    pub hash: String,
    #[prost(uint64, tag = "3")]
    pub offset: u64,
    #[prost(uint64, tag = "4")]
    pub packed: u64,
    #[prost(uint64, tag = "5")]
    pub size: u64,
}
fn block_name(n: &str) -> bool {
    !n.is_empty()
        && n.bytes()
            .all(|b| b.is_ascii_alphanumeric() || b == b'_' || b == b'-')
}
pub fn payload(c: &Client, cdn: &V, block: &Chunk) -> Result<Vec<u8>> {
    ensure!(
        block_name(&block.name) && cdn["encryption"] == 0 && cdn["compression"] == 1,
        "不支持的分发方式"
    );
    let addr = format!(
        "{}/{}{}",
        s(&cdn["url_prefix"]).trim_end_matches('/'),
        block.name,
        s(&cdn["url_suffix"])
    );
    let data = net::bytes(c, &addr, block.packed, 120)?;
    ensure!(data.len() as u64 == block.packed, "压缩包不完整");
    let mut raw = Vec::new();
    let mut decoder = zstd::stream::Decoder::new(data.as_slice())?;
    decoder.window_log_max(27)?;
    decoder.take(block.size + 1).read_to_end(&mut raw)?;
    ensure!(
        raw.len() as u64 == block.size && md5(&raw) == block.hash,
        "资源校验失败"
    );
    Ok(raw)
}
fn parse(raw: &[u8], cdn: Arc<V>) -> Result<Vec<Resource>> {
    let mut files = vec![];
    for e in Manifest::decode(raw)?.entries {
        if e.dir {
            continue;
        }
        let name = e.path.replace('\\', "/");
        relative(&name)?;
        let mut pos = 0u64;
        for b in &e.chunks {
            ensure!(
                block_name(&b.name)
                    && checksum(&b.hash, 32)
                    && b.size > 0
                    && b.size <= 128 << 20
                    && b.packed > 0
                    && b.packed <= 160 << 20
                    && b.offset == pos,
                "无效资源块"
            );
            pos = pos.checked_add(b.size).context("资源块越界")?;
        }
        ensure!(pos == e.size && checksum(&e.hash, 32), "文件清单不完整");
        files.push(Resource {
            name,
            hash: e.hash,
            size: e.size,
            source: Source::Chunks(cdn.clone(), e.chunks),
        });
    }
    Ok(files)
}
pub fn sophon(c: &Client, g: &V, stop: &Stop) -> Result<Plan> {
    let global = g["region"] == "global";
    let branches = net::query(c, global, "getGameBranches")?;
    let branch = &array(&branches["game_branches"])
        .iter()
        .find(|b| net::branch_matches(g, &b["game"]))
        .context("当前区服无可用分支")?["main"];
    let host = if global {
        "sg-public-api.hoyoverse.com"
    } else {
        "api-takumi.mihoyo.com"
    };
    let mut url = https(&format!(
        "https://{host}/downloader/sophon_chunk/api/getBuild"
    ))?;
    for k in ["package_id", "branch", "password"] {
        url.query_pairs_mut().append_pair(k, s(&branch[k]));
    }
    let v = net::get(c, url.as_str())?;
    let data = &v["data"];
    ensure!(
        data["tag"].is_string() && data["tag"] == branch["tag"],
        "分支与资源版本不一致"
    );
    let mut files = Vec::new();
    for key in [
        "game",
        if s(&g["id"]).starts_with("hi3") {
            "asb"
        } else {
            "zh-cn"
        },
    ] {
        running(stop)?;
        let m = array(&data["manifests"])
            .iter()
            .find(|x| x["matching_field"] == key)
            .with_context(|| format!("缺少资源分类 {key}"))?;
        let meta = &m["manifest"];
        let b = Chunk {
            name: s(&meta["id"]).into(),
            size: number(&meta["uncompressed_size"])?,
            packed: number(&meta["compressed_size"])?,
            hash: s(&meta["checksum"]).into(),
            offset: 0,
        };
        ensure!(b.size.max(b.packed) <= 96 << 20, "清单过大");
        let raw = payload(c, &m["manifest_download"], &b)?;
        let group = parse(&raw, Arc::new(m["chunk_download"].clone()))?;
        ensure!(
            group.iter().map(|f| f.size).sum::<u64>() == number(&m["stats"]["uncompressed_size"])?,
            "资源清单容量不符"
        );
        files.extend(group);
    }
    Plan::direct(g, s(&data["tag"]).into(), files)
}
