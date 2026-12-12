const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const { createHash } = require("node:crypto");
const {
  pathsFor,
  prepare,
  space,
  publish,
  checkPart,
} = require("../core/storage.cjs");
const { managedRoot, validateRemoval } = require("../core/manage.cjs");
const { inspect, stage } = require("../core/direct.cjs");
const { md5 } = require("../core/sophon.cjs");
const { install, validate } = require("../core/update.cjs");
const signal = new AbortController().signal;
function setup(t) {
  fs.mkdirSync("work", { recursive: true });
  const home = fs.realpathSync.native(
    fs.mkdtempSync(path.resolve("work", "storage-")),
  );
  t.after(() => fs.rmSync(home, { recursive: true, force: true }));
  const dirs = {
    gamesDir: path.join(home, "games"),
    cacheDir: path.join(home, "temp"),
  };
  return { home, dirs };
}
test("安装与临时缓存隔离，区服独立，已有安装不随设置迁移", (t) => {
  const { home, dirs } = setup(t);
  const g = { id: "rail" };
  const { root, cache } = pathsFor(g, dirs, home);
  assert.equal(root, path.join(dirs.gamesDir, "LunaPort-rail"));
  assert.equal(cache, path.join(dirs.cacheDir, "LunaPort-rail"));
  assert.notEqual(root, pathsFor({ id: "rail-global" }, dirs, home).root);
  assert.equal(
    pathsFor({ ...g, directRoot: root }, { ...dirs, gamesDir: home }, home)
      .root,
    root,
  );
  assert.throws(
    () => pathsFor(g, { ...dirs, cacheDir: dirs.gamesDir }, home),
    /重叠/,
  );
  assert.throws(
    () =>
      pathsFor(
        { ...g, ready: true, exe: path.join(root, "StarRail.exe") },
        dirs,
        home,
      ),
    /冲突/,
  );
  prepare(root);
  prepare(cache);
  assert.throws(
    () => space(root, cache, Number.MAX_SAFE_INTEGER, 1),
    /空间不足/,
  );
  fs.writeFileSync(path.join(root, "file"), "test");
  fs.linkSync(path.join(root, "file"), path.join(cache, "linked"));
  assert.throws(() => checkPart(path.join(cache, "linked")), /缓存文件异常/);
});
test("跨盘复制校验失败保留缓存和已有安装，重试成功清理缓存", async (t) => {
  const { home } = setup(t);
  const from = path.join(home, "partial"),
    to = path.join(home, "game.exe");
  fs.writeFileSync(from, "new");
  fs.writeFileSync(to, "old");
  const move = async () => {
    throw Object.assign(Error(), { code: "EXDEV" });
  };
  await assert.rejects(
    publish(from, to, signal, async () => false, move),
    /校验失败/,
  );
  assert.equal(fs.readFileSync(to, "utf8"), "old");
  assert.equal(fs.readFileSync(from, "utf8"), "new");
  await publish(
    from,
    to,
    signal,
    async (p) => fs.readFileSync(p, "utf8") === "new",
    move,
  );
  assert.deepEqual(fs.readdirSync(home), ["game.exe"]);
  assert.equal(fs.readFileSync(to, "utf8"), "new");
});
test("官方下载复用完整缓存，无需选择目录或重新下载", async (t) => {
  const { home, dirs } = setup(t);
  const { root, cache } = pathsFor({ id: "wuwa-global" }, dirs, home);
  const content = Buffer.from("cached");
  const f = {
    path: "Wuthering Waves.exe",
    size: content.length,
    md5: md5(content),
  };
  const plan = { version: "3.8.0", files: [f] };
  prepare(cache);
  fs.writeFileSync(path.join(cache, f.md5), content);
  const exe = await stage(
    root,
    plan,
    inspect("wuwa-global", plan),
    null,
    signal,
    () => {},
    cache,
  );
  assert.equal(fs.readFileSync(exe, "utf8"), "cached");
  assert.deepEqual(fs.readdirSync(cache), []);
  assert.deepEqual(fs.readdirSync(root), [path.basename(path.dirname(exe))]);
});
test("内置条目可用兼容清单安装、更新、卸载，保留原位置", async (t) => {
  const { home, dirs } = setup(t);
  const g = { id: "silver", source: "https://example.org/index.json" };
  const { root, cache } = pathsFor(g, dirs, home);
  const body = Buffer.from("test");
  const files = [
    {
      path: "game.exe",
      size: 4,
      sha256: createHash("sha256").update(body).digest("hex"),
      url: "game.exe",
    },
  ];
  for (const version of ["1.0", "1.1"]) {
    const m = validate({ version, entry: "game.exe", files }, g.source);
    const exe = await install(
      root,
      m,
      g.local,
      signal,
      () => {},
      async () => new Response(body),
      cache,
    );
    Object.assign(g, { local: version, exe, packageRoot: root, ready: true });
    assert.equal(managedRoot(home, g), root);
    assert.equal(pathsFor(g, { ...dirs, gamesDir: home }, home).root, root);
    assert.equal(validateRemoval(home, g, []), root);
    assert.deepEqual(fs.readdirSync(cache), []);
  }
});
test("鸣潮双端分开，崩坏3欧美服指定分支", () => {
  const { resourceIndex } = require("../core/kuro.cjs");
  assert.notEqual(resourceIndex("wuwa"), resourceIndex("wuwa-global"));
  const os = require("../core/catalog.cjs").games.find(
    (x) => x.id === "hi3-global",
  );
  assert.equal(os.biz, "bh3_global");
  assert.equal(os.branchId, "5TIVvvcwtM");
});
