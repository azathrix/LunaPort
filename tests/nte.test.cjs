const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const { start, target } = require("../core/nte.cjs");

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
    game: { id: "nte", launcher: exe("NTELauncher.exe") },
    client: exe("Client/WindowsNoEditor/HT/Binaries/Win64/HTGame.exe"),
    window: exe("NTELauncher/NTEGame.exe"),
    helper: exe("LunaPortNteAssist.exe"),
  };
}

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
        assert.deepEqual(args, [game.launcher, String(process.pid)]);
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
