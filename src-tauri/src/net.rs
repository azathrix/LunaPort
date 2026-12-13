use crate::*;
use reqwest::{
    blocking::{Client, Response},
    redirect::Policy,
};
use std::io::Read;
use url::Url;

pub fn https(text: &str) -> Result<Url> {
    let u = Url::parse(text)?;
    ensure!(
        u.scheme() == "https" && u.username().is_empty() && u.password().is_none(),
        "仅支持 HTTPS 地址"
    );
    Ok(u)
}
pub fn normalize(raw: &V) -> Result<V> {
    static ADDRESS: std::sync::LazyLock<regex::Regex> = std::sync::LazyLock::new(|| {
        regex::Regex::new(r"(?i)^(?:(https?|socks5)://)?(\[[\da-f:]+\]|[a-z\d.-]+):(\d{1,5})/?$")
            .unwrap()
    });
    let mut out = json!({});
    for k in ["launcher", "cn", "global", "local"] {
        let mode = raw[k]["mode"].as_str().unwrap_or("direct");
        ensure!(
            matches!(mode, "direct" | "custom" | "system"),
            "不支持的网络模式"
        );
        let mut addr = String::new();
        if mode == "custom" {
            let input = s(&raw[k]["address"]).trim();
            let m = ADDRESS
                .captures(input)
                .context("请填写 HTTP、HTTPS 或 SOCKS5 代理主机和端口")?;
            let port = m[3].parse::<u16>().context("代理端口无效")?;
            ensure!(input.len() <= 300 && port > 0, "代理地址无效");
            addr = format!(
                "{}://{}:{port}",
                m.get(1).map_or("http", |v| v.as_str()).to_lowercase(),
                m[2].to_lowercase()
            );
            Url::parse(&addr)?;
        }
        out[k] = json!({"mode":mode,"address":addr});
    }
    Ok(out)
}
pub fn trusted(url: &Url) -> bool {
    url.scheme() == "https"
        && url.port().is_none()
        && url.username().is_empty()
        && url.password().is_none()
        && matches!(
            url.host_str(),
            Some("github.com" | "api.github.com" | "release-assets.githubusercontent.com")
        )
}
pub fn client(proxy: &V, redirects: bool) -> Result<Client> {
    let policy = if redirects {
        Policy::custom(|a| {
            if trusted(a.url()) && a.previous().len() < 8 {
                a.follow()
            } else {
                a.error("Invalid GitHub asset")
            }
        })
    } else {
        Policy::none()
    };
    let mut b = Client::builder()
        .user_agent(concat!("LunaPort/", env!("CARGO_PKG_VERSION")))
        .https_only(true)
        .connect_timeout(Duration::from_secs(12))
        .timeout(Duration::from_secs(20))
        .redirect(policy);
    match s(&proxy["mode"]) {
        "custom" => {
            b = b
                .no_proxy()
                .proxy(reqwest::Proxy::all(s(&proxy["address"]))?)
        }
        "system" => (),
        _ => b = b.no_proxy(),
    }
    Ok(b.build()?)
}
pub fn read(mut r: Response, max: u64) -> Result<Vec<u8>> {
    ensure!(r.status().is_success(), "HTTP {}", r.status());
    let mut bytes = Vec::new();
    (&mut r).take(max + 1).read_to_end(&mut bytes)?;
    ensure!(bytes.len() as u64 <= max, "内容超出大小限制");
    Ok(bytes)
}
pub fn bytes(c: &Client, addr: &str, max: u64, seconds: u64) -> Result<Vec<u8>> {
    let r = c
        .get(https(addr)?)
        .timeout(Duration::from_secs(seconds))
        .send()
        .map_err(|e| e.without_url())?;
    read(r, max)
}
pub fn get(c: &Client, addr: &str) -> Result<V> {
    Ok(serde_json::from_slice(&bytes(c, addr, 16 << 20, 20)?)?)
}
pub fn query(c: &Client, global: bool, endpoint: &str) -> Result<V> {
    let (domain, id) = if global {
        ("sg-hyp-api.hoyoverse.com", "VYTpXlbWo8&language=zh-tw")
    } else {
        ("hyp-api.mihoyo.com", "jGHBHlcOq1&language=zh-cn")
    };
    let sep = if endpoint.contains('?') { '&' } else { '?' };
    let d = get(
        c,
        &format!("https://{domain}/hyp/hyp-connect/api/{endpoint}{sep}launcher_id={id}"),
    )?;
    ensure!(d["retcode"] == 0, "米哈游接口不可用");
    Ok(d["data"].clone())
}
pub fn branch_matches(g: &V, b: &V) -> bool {
    b["biz"] == g["biz"] && (!g["branchId"].is_string() || b["id"] == g["branchId"])
}
pub fn post_allowed(g: &V, link: &str) -> bool {
    if g["id"] == "silver" {
        return silver::allowed(link);
    }
    let Ok(u) = https(link) else { return false };
    if u.port().is_some() {
        return false;
    }
    let host = u.host_str().unwrap_or_default();
    let global = g["region"] == "global";
    if g["indexUrl"].is_string() {
        let (domain, pat) = if global {
            (
                "wutheringwaves.kurogames.com",
                r"^/(en|zh-tw)/main/news/detail/[0-9]+$",
            )
        } else {
            ("mc.kurogames.com", r"^/main/news/detail/[0-9]+$")
        };
        return host == domain && regex::Regex::new(pat).unwrap().is_match(u.path());
    }
    let allowed: &[&str] = if global {
        &["hoyoverse.com", "hoyolab.com", "hoyo.link"]
    } else {
        &["mihoyo.com", "miyoushe.com"]
    };
    g["biz"].is_string()
        && allowed
            .iter()
            .any(|d| host == *d || host.ends_with(&format!(".{d}")))
}
pub fn feed(c: &Client, g: &V, lang: &str) -> Result<V> {
    let global = g["region"] == "global";
    if g["indexUrl"].is_string() {
        let locale = if !global {
            "zh"
        } else if lang == "en" {
            "en"
        } else {
            "zh-tw"
        };
        let origin = if global {
            "https://hw-media-cdn-mingchao.kurogame.com"
        } else {
            "https://media-cdn-mingchao.kurogame.com"
        };
        let site = if global {
            format!("https://wutheringwaves.kurogames.com/{locale}")
        } else {
            "https://mc.kurogames.com".to_string()
        };
        let data = get(
            c,
            &format!("{origin}/akiwebsite/website2.0/json/G152/{locale}/MainMenu.json"),
        )?;
        let cover = s(&data["pcTopPicture"]["coverImage"]);
        let mut rows = array(&data["article"]).iter().collect::<Vec<_>>();
        rows.sort_by(|a, b| s(&b["startTime"]).cmp(s(&a["startTime"])));
        let mut seen = HashSet::new();
        let date = regex::Regex::new(r"^[0-9]{4}-[0-9]{2}-[0-9]{2} ")?;
        let posts = rows
            .into_iter()
            .filter_map(|x| {
                let id = x["articleId"].as_u64()?;
                let title = s(&x["articleTitle"]).trim();
                let day = s(&x["startTime"]);
                if id == 0 || title.is_empty() || !date.is_match(day) || !seen.insert(id) {
                    return None;
                }
                Some(json!({
                    "title": title, "date": day[5..10].replace('-', "/"),
                    "link": format!("{site}/main/news/detail/{id}")
                }))
            })
            .take(3)
            .collect::<Vec<_>>();
        return Ok(
            json!({"art":cover.starts_with(&format!("{origin}/")).then_some(cover),"posts":posts}),
        );
    }
    if !g["biz"].is_string() {
        return Ok(V::Null);
    }
    let d = query(c, global, "getGames")?;
    let entry = array(&d["games"])
        .iter()
        .find(|b| branch_matches(g, b))
        .context("未找到对应区服")?;
    let id = s(&entry["id"]);
    ensure!(
        !id.is_empty() && id.bytes().all(|b| b.is_ascii_alphanumeric()),
        "区服无效"
    );
    let data = query(c, global, &format!("getGameContent?game_id={id}"))?;
    let posts = array(&data["content"]["posts"])
        .iter()
        .filter(|p| p["title"].is_string() && post_allowed(g, s(&p["link"])))
        .take(3)
        .map(|p| json!({"title":p["title"],"link":p["link"],"date":p["date"]}))
        .collect::<Vec<_>>();
    Ok(
        json!({"onlineIcon":entry["display"]["icon"]["url"],"art":entry["display"]["background"]["url"],"posts":posts}),
    )
}
