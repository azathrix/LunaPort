const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const crypto = require("node:crypto");
const { scan, compare, version } = require("../core/catalog.cjs");
const { validate, install, url } = require("../core/update.cjs");
const kuro = require("../core/kuro.cjs");
const bytes = Buffer.from("LunaPort regression fixture");
const digest = crypto.createHash("sha256").update(bytes).digest("hex");
function fixture(t) {
  fs.mkdirSync("work", { recursive: true });
  const base = fs.mkdtempSync(path.resolve("work", "test-"));
  t.after(() => fs.rmSync(base, { recursive: true, force: true }));
  return base;
}
const source = "https://example.org/manifest.json";
const record = {
  path: "bin/demo.exe",
  sha256: digest,
  size: bytes.length,
  url: "demo.exe",
};
function make(f = record) {
  return validate({ version: "1.2", entry: f.path, files: [f] }, source);
}
const signal = new AbortController().signal;
const noop = () => {};
test("版本比较按数字处理", () => {
  assert.equal(compare("1.10", "1.9"), 1);
  assert.equal(compare("3.1", "3.1.0"), 0);
  assert.equal(compare("2.1", "3.1"), -1);
});
test("扫描版本化启动器并过滤非官服", (t) => {
  const r = fixture(t);
  for (const v of ["1.9.0", "1.10.0", "temp"]) {
    const d = path.join(r, "AzurPromilia", v);
    fs.mkdirSync(d, { recursive: true });
    fs.writeFileSync(path.join(d, "launcher.exe"), "");
  }
  assert.equal(
    scan([r]).azur.launcher,
    path.join(r, "AzurPromilia", "1.10.0", "launcher.exe"),
  );
  for (const n of [1, 14]) {
    fs.writeFileSync(
      path.join(r, "config.ini"),
      "game_version=3.2.1\r\nchannel=" + n,
    );
    assert.equal(
      version(path.join(r, "demo.exe")),
      n === 1 ? "3.2.1" : undefined,
    );
  }
});
test("拒绝越界路径、设备名、降级协议与跨源文件", () => {
  for (const p of [
    "../x.exe",
    "a/../../x.exe",
    "a\\x.exe",
    "c:/x.exe",
    "con.exe",
    "a./x.exe",
    "/x.exe",
    "a:x.exe",
  ])
    assert.throws(() => make({ ...record, path: p }));
  assert.throws(() => url("http://example.org"));
  assert.throws(() => make({ ...record, url: "https://other.example/x" }));
  assert.throws(() => make({ ...record, sha256: "deadbeef" }));
});
test("暂停后按 Range 续传，校验完成后本地复用，损坏时修复", async (t) => {
  const r = fixture(t),
    m = make();
  const stop = new AbortController();
  async function* stream() {
    yield bytes.subarray(0, 4);
    await new Promise((r) => setTimeout(r, 50));
    stop.abort();
    yield bytes.subarray(4);
  }
  await assert.rejects(
    install(r, m, null, stop.signal, noop, async () => ({
      status: 200,
      body: stream(),
    })),
    { name: "AbortError" },
  );
  const p = await install(r, m, null, signal, noop, async (_, opts) => {
    assert.equal(opts.headers.Range, "bytes=4-");
    return new Response(bytes.subarray(4), {
      status: 206,
      headers: {
        "content-range": "bytes 4-" + (bytes.length - 1) + "/" + bytes.length,
      },
    });
  });
  assert.deepEqual(fs.readFileSync(p), bytes);
  assert.equal(
    await install(r, m, null, signal, noop, async () =>
      assert.fail("重复下载"),
    ),
    p,
  );
  fs.writeFileSync(p, "broken");
  await install(r, m, null, signal, noop, async () => new Response(bytes));
  assert.deepEqual(fs.readFileSync(p), bytes);
});
test("拒绝哈希不符和版本倒退", async (t) => {
  const r = fixture(t),
    m = make();
  await assert.rejects(install(r, m, "2.0", signal, noop), /降级/);
  await assert.rejects(
    install(
      r,
      m,
      null,
      signal,
      noop,
      async () => new Response(Buffer.alloc(bytes.length)),
    ),
    /SHA-256/,
  );
  assert.equal(
    fs.readdirSync(r, { recursive: true }).some((p) => p.endsWith(".exe")),
    false,
  );
});
test("鸣潮直启只传本机当前版本的资源档位，旧包和空目录不参与", async (t) => {
  const root = path.join(fixture(t), "鸣潮 & test's game");
  const exe = path.join(root, "Wuthering Waves.exe");
  const put = (name, data = "") => {
    const p = path.join(root, name);
    fs.mkdirSync(path.dirname(p), { recursive: true });
    fs.writeFileSync(p, JSON.stringify(data));
  };
  put("Wuthering Waves.exe");
  put("Client/Content/HD/test.pak");
  put("Client/Content/UHD/test.sig");
  const launched = [];
  const run = async (ps, args, options) => {
    assert.match(ps, /powershell\.exe$/i);
    assert.ok(!args.join(" ").includes(exe));
    assert.equal(options.windowsHide, true);
    assert.equal(options.env.LUNAPORT_GAME_EXE, exe);
    launched.push(options.env.LUNAPORT_GAME_ARGS);
  };
  await kuro.launch(exe, run);
  put("Client/Content/SD/test.pak");
  put("launcherDownloadConfig.json", {
    bundles: { SD: { version: "3.7.1" }, HD: { version: "3.8.0" } },
  });
  await kuro.launch(exe, run);
  put("launcherDownloadConfig/common.json", { version: "3.8.1" });
  await assert.rejects(kuro.launch(exe, run), /校验修复/);
  put("launcherDownloadConfig/sd.json", { version: "3.8.1" });
  await kuro.launch(exe, run);
  put("Client/Content/UHD/test.pak");
  put("launcherDownloadConfig/uhd.json", { version: "3.8.1" });
  await kuro.launch(exe, run);
  await assert.rejects(
    kuro.launch(path.join(root, "Client-Win64-Shipping.exe"), run),
    /根目录/,
  );
  await assert.rejects(
    kuro.launch(exe, async () => {
      throw Error("cancel");
    }),
    /启动失败/,
  );
  assert.deepEqual(launched, [
    "-krqlv=hd",
    "-krqlv=hd",
    "-krqlv=sd",
    "-krqlv=uhd",
  ]);
});
test("鸣潮不把预下载目录当成已安装版本", async (t) => {
  const r = fixture(t);
  const dest = "Client/Binaries/Win64/Client-Win64-Shipping.exe";
  const exe = path.join(r, "Wuthering Waves.exe");
  fs.writeFileSync(exe, "");
  fs.mkdirSync(path.dirname(path.join(r, dest)), { recursive: true });
  fs.writeFileSync(path.join(r, dest), bytes);
  for (const v of ["1.0.0", "2.0.0"]) {
    const d = path.join(r, "launcherDownload/common", v);
    fs.mkdirSync(d, { recursive: true });
    fs.writeFileSync(
      path.join(d, "OriginResource.json"),
      JSON.stringify({
        resource: [
          {
            dest,
            size: bytes.length,
            md5: crypto
              .createHash("md5")
              .update(v === "1.0.0" ? bytes : "new")
              .digest("hex"),
          },
        ],
      }),
    );
  }
  assert.equal(await kuro.installed(exe), "1.0.0");
});
test("清单生成及跨版本复用不会改写旧版", async (t) => {
  const generate = require("../scripts/manifest.cjs");
  const dir = fixture(t),
    root = fixture(t);
  fs.writeFileSync(path.join(dir, "demo.exe"), bytes);
  await generate(dir, "demo.exe", "1.0.0");
  const m = validate(
    JSON.parse(fs.readFileSync(path.join(dir, "manifest.json"), "utf8")),
    source,
  );
  const p = await install(
    root,
    m,
    null,
    signal,
    noop,
    async () => new Response(bytes),
  );
  const q = await install(
    root,
    { ...m, version: "1.1.0" },
    "1.0.0",
    signal,
    noop,
    async () => assert.fail("不应重复下载"),
  );
  assert.notEqual(p, q);
  assert.deepEqual(fs.readFileSync(q), bytes);
  fs.writeFileSync(q, "changed");
  assert.deepEqual(fs.readFileSync(p), bytes);
});
test("共享启动器不等于游戏已安装，保留手动选择和移除记录", (t) => {
  const { library } = require("../core/catalog.cjs");
  const root = fixture(t);
  fs.mkdirSync(path.join(root, "HoYoPlay"));
  fs.writeFileSync(path.join(root, "HoYoPlay/launcher.exe"), "");
  const state = { items: {} };
  const ids = () => library(state, scan([root])).map((x) => x.id);
  assert.deepEqual(ids(), []);
  fs.mkdirSync(path.join(root, "Star Rail Game"));
  fs.writeFileSync(path.join(root, "Star Rail Game/StarRail.exe"), "");
  assert.deepEqual(ids(), ["rail"]);
  state.items.azur = { name: "原有手动绑定" };
  state.membership = { rail: false, silver: true };
  assert.deepEqual(ids(), ["azur", "silver"]);
  state.membership.rail = true;
  assert.deepEqual(ids(), ["rail", "azur", "silver"]);
});
test("近 30 天按实际启动计数，忽略历史手动分组，区服独立", () => {
  const { activity, record } = require("../core/library.cjs");
  const s = {
      activity: {
        rail: { mode: "quiet", launches: [] },
        "rail-global": { mode: "pin", launches: [] },
      },
    },
    day = 86400000;
  for (const n of [1, 2, 3]) record(s, "rail", "launch", day * n);
  assert.deepEqual(activity(s, "rail", 4 * day), {
    plays: 3,
    lastPlay: 3 * day,
  });
  assert.equal(activity(s, "rail", 31 * day).plays, 2);
  assert.deepEqual(activity(s, "rail-global", 4 * day), {
    plays: 0,
    lastPlay: 0,
  });
  assert.deepEqual(activity(JSON.parse(JSON.stringify(s)), "rail", 100 * day), {
    plays: 0,
    lastPlay: 0,
  });
  assert.throws(() => record(s, "rail", "invalid"));
  assert.throws(() => record(s, "rail", "pin"));
});
test("双端原神独立扫描，海外版不继承国服启动器或更新分支", (t) => {
  const { games } = require("../core/catalog.cjs");
  const root = fixture(t);
  for (const dir of ["HoYoPlay", "Genshin Impact Game"])
    fs.mkdirSync(path.join(root, dir));
  for (const exe of [
    "HoYoPlay/launcher.exe",
    "Genshin Impact Game/GenshinImpact.exe",
    "Genshin Impact Game/YuanShen.exe",
  ])
    fs.writeFileSync(path.join(root, exe), "");
  const found = scan([root]);
  assert.ok(found.genshin.launcher);
  assert.notEqual(found.genshin.exe, found["genshin-global"].exe);
  assert.equal(found["genshin-global"].launcher, undefined);
  for (const game of games.filter((x) => x.region === "global")) {
    assert.match(game.site, /^https:\/\//);
    assert.notEqual(
      new URL(game.site).hostname,
      new URL(games.find((x) => x.id === game.id.slice(0, -7)).site).hostname,
    );
    if (game.biz) assert.match(game.biz, /_global$/);
  }
});
