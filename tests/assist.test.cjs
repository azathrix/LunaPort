const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const { start, target } = require("../core/assist.cjs");
const { plan, execute } = require("../core/launch.cjs");
const { scan, games, library } = require("../core/catalog.cjs");

function fixture(t) {
  fs.mkdirSync("work", { recursive: true });
  const dir = fs.mkdtempSync(path.resolve("work/NTE test-"));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  function exe(name) {
    const file = path.join(dir, name);
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, "");
    return file;
  }
  return {
    dir,
    exe,
    game: { id: "nte", launcher: exe("NTELauncher.exe") },
    client: exe("Client/WindowsNoEditor/HT/Binaries/Win64/HTGame.exe"),
    window: exe("NTELauncher/NTEGame.exe"),
    helper: exe("LunaPortLaunchAssist.exe"),
  };
}

test("蓝色星原限定国服游戏本体，使用独立工作目录和固定参数", async (t) => {
  const { exe } = fixture(t);
  const game = { id: "azur", exe: exe("游戏 &' test/AzurPromilia.exe") };
  assert.equal(plan({ ...game, id: "azur-global" }), undefined);
  assert.equal(plan({ ...game, exe: "launcher.exe" }), undefined);
  assert.equal(plan({ ...game, source: "https://example.org" }), undefined);
  await execute(plan(game), async (ps, args, options) => {
    assert.equal(options.env.LUNAPORT_GAME_EXE, game.exe);
    assert.equal(options.env.LUNAPORT_GAME_CWD, path.dirname(game.exe));
    assert.equal(
      options.env.LUNAPORT_GAME_ARGS,
      "-dx11 -start=azurpromilia_launcher",
    );
    assert.ok(!args.join(" ").includes(game.exe));
  });
});

test("终末地只托管同一安装目录，异环不再无参直开 HTGame", (t) => {
  const { exe, game, client } = fixture(t);
  const end = {
    id: "endfield",
    exe: exe("games/Endfield Game/Endfield.exe"),
    launcher: exe("Launcher.exe"),
  };
  assert.equal(target(end), end.launcher);
  assert.equal(target({ ...end, exe: exe("other/Endfield.exe") }), undefined);
  assert.equal(target({ ...end, id: "endfield-global" }), undefined);
  assert.deepEqual(plan(end), {
    exe: end.launcher,
    args: "--game=Endfield --reason=4",
    official: true,
  });
  assert.deepEqual(plan({ ...game, exe: client }), {
    exe: game.launcher,
    args: "",
    official: true,
  });
  assert.deepEqual(plan(game), plan({ ...game, exe: client }));
  assert.throws(() => plan({ id: "nte", exe: client }), /NTELauncher/);
  assert.throws(() => plan({ ...end, launcher: undefined }), /鹰角/);
  assert.equal(plan({ id: "nte-global", exe: client }), undefined);
});

test(
  "鹰角只接受当前线程、当前会话、选中终末地且可以启动的记录",
  { skip: process.platform !== "win32" },
  (t) => {
    const { execFileSync } = require("node:child_process");
    const { dir } = fixture(t);
    const output = path.join(dir, "CheckButton.exe");
    const compiler = path.join(
      process.env.SystemRoot,
      "Microsoft.NET/Framework64/v4.0.30319/csc.exe",
    );
    execFileSync(
      compiler,
      [
        "/nologo",
        "/codepage:65001",
        "/out:" + output,
        path.resolve(__dirname, "../build/EndfieldButton.cs"),
        path.join(__dirname, "EndfieldButtonTest.cs"),
      ],
      { windowsHide: true, stdio: "inherit" },
    );
    execFileSync(output, [], { windowsHide: true, stdio: "inherit" });
  },
);

test("新增目录不默认入库，暖暖选最新入口，燕云支持极速版，卡拉彼丘需完整目录", (t) => {
  const { dir, exe } = fixture(t);
  const nikki = exe("InfinityNikki Launcher/launcher.exe");
  const starter = exe("InfinityNikki Launcher/1.10.0/xstarter.exe");
  exe("InfinityNikki Launcher/1.9.0/xstarter.exe");
  exe("InfinityNikki Launcher/backup/xstarter.exe");
  exe("yysls/launcher.exe");
  const sdk = exe("Calabiyau/CalabiYau.exe");
  const state = { items: {} };
  assert.deepEqual(library(state, scan([dir])), []);
  const wrapper = exe("Calabiyau/Calabiyau/CalabiyauGame/Calabiyau.exe");
  const yysls = exe("yysls/yysls_fast/Engine/Binaries/Win64rh/yysls.exe");
  exe(games.find((g) => g.id === "nikki").exe);
  const found = scan([dir]);
  assert.deepEqual(
    library(state, found).map((g) => g.id),
    ["nikki", "yysls", "calabiyau"],
  );
  for (const id of ["nikki", "yysls", "calabiyau"]) {
    assert.ok(
      games.find((g) => g.id === id + "-global").site.startsWith("https://"),
    );
    assert.equal(found[id + "-global"].exe, undefined);
    assert.equal(plan({ ...found[id], id: id + "-global" }), undefined);
  }
  assert.deepEqual(plan({ id: "nikki", exe: found.nikki.exe }), {
    exe: starter,
    cwd: path.dirname(nikki),
    args: "-skiplauncher",
  });
  assert.deepEqual(plan({ id: "yysls", ...found.yysls }), {
    exe: yysls,
    args: "--launch-type=launcher",
  });
  assert.deepEqual(plan({ id: "calabiyau", exe: wrapper }), {
    exe: sdk,
    args: "",
    official: true,
  });
});

test("仅托管完整异环国服安装，兼容旧版把启动器绑定为游戏的配置", (t) => {
  const { game, client, window } = fixture(t);
  assert.equal(target(game), game.launcher);
  assert.equal(target({ id: "nte", exe: game.launcher }), game.launcher);
  assert.equal(target({ ...game, exe: client }), game.launcher);
  assert.equal(target({ ...game, exe: window }), undefined);
  assert.equal(target({ ...game, id: "nte-global" }), undefined);
  assert.equal(target({ ...game, source: "https://example.org" }), undefined);
  fs.unlinkSync(window);
  assert.equal(target(game), undefined);
});

test("先打开指定官方入口，托管助手只调用一次，失败不冒充游戏启动成功", async (t) => {
  const { game, helper } = fixture(t);
  for (const [code, status] of [
    "started",
    "error",
    "manual",
    "running",
    "cancelled",
    "timeout",
  ].entries()) {
    const calls = [];
    const result = start(
      game,
      helper,
      async (exe) => {
        calls.push(exe);
        return "";
      },
      async (exe, args, options) => {
        calls.push(exe);
        assert.deepEqual(args, [game.launcher, String(process.pid), "nte"]);
        assert.ok(options.windowsHide);
        if (code) throw Object.assign(Error("fixture"), { code });
      },
    );
    if (code === 1) await assert.rejects(result, /托管启动未完成/);
    else assert.equal(await result, status);
    assert.deepEqual(calls, [game.launcher, helper]);
  }
  await assert.rejects(
    start(game, helper, async () => "启动被取消", assert.fail),
    /启动被取消/,
  );
});
