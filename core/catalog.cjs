const fs = require("node:fs");
const path = require("node:path");
const { editions } = require("./library.cjs");
const games = editions(require("../games.json"));
const file = (p) =>
  !!p && !!fs.statSync(p, { throwIfNoEntry: false })?.isFile();
const compare = (a, b) => {
  const x = a.split(".").map(Number),
    y = b.split(".").map(Number);
  for (let i = 0; i < Math.max(x.length, y.length); i++) {
    const d = (x[i] || 0) - (y[i] || 0);
    if (d) return Math.sign(d);
  }
  return 0;
};
function versionedExe(base, name) {
  try {
    return fs
      .readdirSync(base, { withFileTypes: true })
      .filter((d) => d.isDirectory() && /^\d+(\.\d+){2,}$/.test(d.name))
      .map((d) => d.name)
      .sort(compare)
      .reverse()
      .map((v) => path.join(base, v, name))
      .find(file);
  } catch (e) {
    if (!["ENOENT", "EACCES", "EPERM", "ENOTDIR"].includes(e.code)) throw e;
  }
}

function scan(roots) {
  const find = (rel) => rel && roots.map((r) => path.join(r, rel)).find(file);
  const installed = (exe, launcher) => ({
    exe,
    launcher: file(launcher) ? launcher : undefined,
  });
  return Object.fromEntries(
    games.map((g) => {
      let launcher =
        g.region === "global"
          ? undefined
          : find(g.biz ? "HoYoPlay/launcher.exe" : g.launcher);
      if (g.versioned)
        for (const root of roots) {
          launcher = versionedExe(path.join(root, g.versioned), "launcher.exe");
          if (launcher) break;
        }
      if (g.id === "yysls") {
        for (const root of roots) {
          const base = path.join(root, "yysls");
          for (const edition of ["yysls_medium", "yysls_fast"]) {
            for (const bin of ["Win64r", "Win64rh"]) {
              const exe = path.join(
                base,
                edition,
                "Engine/Binaries",
                bin,
                "yysls.exe",
              );
              if (file(exe))
                return [g.id, installed(exe, path.join(base, "launcher.exe"))];
            }
          }
        }
      }
      if (g.id === "nikki" || g.id === "calabiyau") {
        for (const root of roots) {
          const exe = path.join(root, g.exe);
          if (file(exe) && (!g.marker || file(path.join(root, g.marker))))
            return [g.id, installed(exe, path.join(root, g.launcher))];
        }
        return [g.id, { launcher }];
      }
      return [g.id, { exe: find(g.exe), launcher, marker: find(g.marker) }];
    }),
  );
}
function version(exe) {
  if (!exe) return;
  const p = path.join(path.dirname(exe), "config.ini");
  if (!file(p)) return;
  const ini = fs.readFileSync(p, "utf8");
  if (!/^channel=1\s*$/m.test(ini)) return;
  return ini.match(/^game_version=(\d+(?:\.\d+)+)\s*$/m)?.[1];
}
async function query(endpoint, global = false, request = fetch) {
  const api = global
    ? "https://sg-hyp-api.hoyoverse.com/hyp/hyp-connect/api/"
    : "https://hyp-api.mihoyo.com/hyp/hyp-connect/api/";
  const r = await request(
    api +
      endpoint +
      (endpoint.includes("?") ? "&" : "?") +
      (global
        ? "launcher_id=VYTpXlbWo8&language=zh-tw"
        : "launcher_id=jGHBHlcOq1&language=zh-cn"),
    { signal: AbortSignal.timeout(12000), redirect: "error" },
  );
  if (!r.ok) throw Error("HTTP " + r.status);
  const data = await r.json();
  if (data.retcode !== 0) throw Error("米哈游接口不可用");
  return data.data;
}
async function branches(global = false, request = fetch) {
  const [{ game_branches }, info] = await Promise.all([
    query("getGameBranches", global, request),
    query("getAllGameBasicInfo", global, request).catch(() => null),
  ]);
  const art = Object.fromEntries(
    (info?.game_info_list || []).map((b) => [
      b.game.id,
      b.backgrounds?.[0]?.background?.url,
    ]),
  );
  return Object.fromEntries(
    game_branches
      .filter(
        (b) =>
          games.some(
            (g) =>
              g.biz === b.game.biz &&
              (!g.branchId || g.branchId === b.game.id) &&
              g.region === (global ? "global" : "cn"),
          ) && /^\d+(\.\d+)+$/.test(b.main?.tag),
      )
      .map((b) => [
        b.game.biz,
        {
          remote: b.main.tag,
          pre: b.pre_download?.tag,
          gameId: global ? undefined : b.game.id,
          art: art[b.game.id],
        },
      ]),
  );
}
async function news(id, request = fetch) {
  if (!/^[a-zA-Z0-9]+$/.test(id)) throw Error("无效游戏编号");
  const { content } = await query(
    "getGameContent?game_id=" + id,
    false,
    request,
  );
  return content.posts
    .slice(0, 8)
    .map(({ title, date, link }) => ({ title, date, link }));
}
// 共享启动器只能说明平台存在，不能证明旗下每款游戏都已安装。
function library(state, locations) {
  return games.filter(({ id }) => {
    const choice = state.membership?.[id];
    if (typeof choice === "boolean") return choice;
    return state.items[id] || locations[id]?.exe || locations[id]?.marker;
  });
}
module.exports = {
  versionedExe,
  query,
  library,
  games,
  file,
  compare,
  scan,
  version,
  branches,
  news,
};
