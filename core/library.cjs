// 旧版 ID 保留给国服。外服是独立安装记录，不继承国服目录、官网或更新源。
function editions(catalog) {
  const entries = catalog.map((g) => ({ ...g, region: "cn" }));
  for (const g of catalog) {
    const { id, name, en, brand, color, visual } = g;
    const global = {
      id: id + "-global",
      region: "global",
      name,
      en,
      brand,
      color,
      visual,
    };
    if (["genshin", "rail", "zzz"].includes(id))
      global.biz = g.biz.replace(/_cn$/, "_global");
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
  const mode = entry?.mode || "auto";
  return {
    mode,
    plays: launches.length,
    lastPlay: launches.at(-1) || 0,
    frequent: mode === "pin" || (mode === "auto" && launches.length >= 3),
  };
}
function record(state, id, change, now = Date.now()) {
  state.activity ??= {};
  const item = (state.activity[id] ??= { mode: "auto", launches: [] });
  if (change === "launch") {
    item.launches = item.launches.filter((t) => t > now - month);
    item.launches.push(now);
  } else if (["pin", "auto", "quiet"].includes(change)) item.mode = change;
  else throw Error("未知分组");
  return activity(state, id, now);
}
module.exports = { editions, activity, record };
