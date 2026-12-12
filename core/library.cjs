const globalVisuals = require("./global-visuals.json");
// 旧版 ID 保留给国服。外服是独立安装记录，不继承国服目录、官网或更新源。
const globalSites = {
  genshin: "https://genshin.hoyoverse.com/",
  rail: "https://hsr.hoyoverse.com/",
  zzz: "https://zenless.hoyoverse.com/",
  hi3: "https://honkaiimpact3.hoyoverse.com/",
  wuwa: "https://wutheringwaves.kurogames.com/en/",
  pgr: "https://pgr.kurogame.net/",
  endfield: "https://endfield.gryphline.com/",
  azur: "https://azurpromilia.com/",
  silver: "https://silverpalace.elementagames.com/",
  nte: "https://nte.perfectworld.com/",
  nikki: "https://infinitynikki.infoldgames.com/",
  yysls: "https://www.wherewindsmeetgame.com/",
  calabiyau: "https://www.strinova.com/en-US/download",
};
function editions(catalog) {
  const entries = catalog.map((g) => ({ ...g, region: "cn" }));
  for (const g of catalog) {
    const { id, name, en, brand, color, visual } = g;
    const global = {
      id: id + "-global",
      region: "global",
      site: globalSites[id],
      name,
      en,
      brand,
      color,
      visual: { art: visual?.art, ...globalVisuals[id] },
    };
    if (["genshin", "rail", "zzz", "hi3"].includes(id))
      global.biz = g.biz.replace(/_cn$/, "_global");
    if (id === "hi3") global.branchId = "5TIVvvcwtM"; // HoYoPlay glb_official
    if (id === "genshin") global.exe = "Genshin Impact Game/GenshinImpact.exe";
    entries.push(global);
  }
  return entries;
}
const month = 30 * 86400000;
function activity(state, id, now = Date.now()) {
  const entry = state.activity?.[id];
  const launches = (entry?.launches || []).filter(
    (t) => t > now - month && t <= now,
  );
  return {
    plays: launches.length,
    lastPlay: launches.at(-1) || 0,
  };
}
function record(state, id, change, now = Date.now()) {
  state.activity ??= {};
  if (change !== "launch") throw Error("未知操作");
  const item = (state.activity[id] ??= { launches: [] });
  item.launches = item.launches.filter((t) => t > now - month && t <= now);
  item.launches.push(now);
  return activity(state, id, now);
}
module.exports = { editions, activity, record };
