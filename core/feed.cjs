const { query } = require("./catalog.cjs");

function postAllowed(game, link) {
  try {
    const u = new URL(link);
    if (u.protocol !== "https:" || u.username || u.password || u.port)
      return false;
    if (game.id === "wuwa" || game.id === "wuwa-global") {
      return game.id === "wuwa"
        ? u.hostname === "mc.kurogames.com" &&
            /^\/main\/news\/detail\/\d+$/.test(u.pathname)
        : u.hostname === "wutheringwaves.kurogames.com" &&
            /^\/(en|zh-tw)\/main\/news\/detail\/\d+$/.test(u.pathname);
    }
    if (!game.biz) return false;
    return game.region === "global"
      ? /(^|\.)(hoyoverse\.com|hoyolab\.com|hoyo\.link)$/.test(u.hostname)
      : /(^|\.)(mihoyo\.com|miyoushe\.com)$/.test(u.hostname);
  } catch {
    return false;
  }
}

async function waves(global, lang, request) {
  const locale = global ? (lang === "en" ? "en" : "zh-tw") : "zh";
  const origin = global
    ? "https://hw-media-cdn-mingchao.kurogame.com"
    : "https://media-cdn-mingchao.kurogame.com";
  const site = global
    ? "https://wutheringwaves.kurogames.com/" + locale
    : "https://mc.kurogames.com";
  const res = await request(
    origin + "/akiwebsite/website2.0/json/G152/" + locale + "/MainMenu.json",
    { redirect: "error", signal: AbortSignal.timeout(10000) },
  );
  if (!res.ok) throw Error("HTTP " + res.status);
  const { pcTopPicture, article } = await res.json();
  const cover = pcTopPicture?.coverImage;
  const posts = [];
  const seen = new Set();
  // 官网将同一篇公告同时列在多个栏目，只保留一次。
  const rows = (Array.isArray(article) ? article : [])
    .filter(
      (a) =>
        Number.isSafeInteger(a?.articleId) &&
        a.articleId > 0 &&
        typeof a.articleTitle === "string" &&
        a.articleTitle.trim() &&
        /^\d{4}-\d{2}-\d{2} /.test(a.startTime),
    )
    .sort((a, b) => b.startTime.localeCompare(a.startTime));
  for (const row of rows) {
    if (seen.has(row.articleId)) continue;
    seen.add(row.articleId);
    posts.push({
      title: row.articleTitle.trim(),
      date: row.startTime.slice(5, 10).replace("-", "/"),
      link: site + "/main/news/detail/" + row.articleId,
    });
    if (posts.length === 3) break;
  }
  return {
    art:
      typeof cover === "string" && cover.startsWith(origin + "/")
        ? cover
        : undefined,
    posts,
  };
}

async function feed(game, lang, request = fetch) {
  const global = game.region === "global";
  if (game.id === "wuwa" || game.id === "wuwa-global")
    return waves(global, lang, request);
  if (!game.biz) return;
  const { games } = await query("getGames", global, request);
  const entry = games.find(
    (x) => x.biz === game.biz && (!game.branchId || x.id === game.branchId),
  );
  if (!entry || !/^[a-zA-Z0-9]+$/.test(entry.id)) throw Error("未找到对应区服");
  const { content } = await query(
    "getGameContent?game_id=" + entry.id,
    global,
    request,
  );
  const posts = (content?.posts || [])
    .filter((p) => typeof p?.title === "string" && postAllowed(game, p.link))
    .slice(0, 3)
    .map(({ title, date, link }) => ({ title, date, link }));
  return {
    onlineIcon: entry.display?.icon?.url,
    art: entry.display?.background?.url,
    posts,
  };
}
module.exports = { feed, postAllowed };
