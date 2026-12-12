const path = require("node:path");
const { promisify } = require("node:util");
const execFile = promisify(require("node:child_process").execFile);
const { file } = require("./catalog.cjs");

// Earlier versions allowed the official launcher to be bound as the game.
// Keep that binding intact, but never pass it off as a successful game start.
function target(game) {
  if (game.source) return;
  if (
    game.id === "endfield" &&
    file(game.exe) &&
    file(game.launcher) &&
    /^launcher\.exe$/i.test(path.basename(game.launcher)) &&
    !path.relative(
      game.exe,
      path.join(
        path.dirname(game.launcher),
        "games/Endfield Game/Endfield.exe",
      ),
    )
  )
    return game.launcher;
  if (game.id !== "nte") return;
  const launcher = game.launcher || game.exe;
  if (!launcher || !/^NTELauncher\.exe$/i.test(path.basename(launcher))) return;
  const root = path.dirname(launcher);
  const client = path.join(
    root,
    "Client/WindowsNoEditor/HT/Binaries/Win64/HTGame.exe",
  );
  if (
    game.exe &&
    path.relative(launcher, game.exe) &&
    path.relative(client, game.exe)
  )
    return;
  if (
    file(launcher) &&
    file(client) &&
    file(path.join(root, "NTELauncher/NTEGame.exe"))
  )
    return launcher;
}

async function start(game, helper, open, run = execFile) {
  const launcher = target(game);
  if (!launcher || !file(helper))
    throw Error("请检查国服安装目录和月港启动助手");
  const error = await open(launcher);
  if (error) throw Error(error);
  try {
    await run(helper, [launcher, String(process.pid), game.id], {
      windowsHide: true,
      timeout: 90000,
    });
    return "started";
  } catch (err) {
    if (err.code === 3) return "running";
    if (err.code === 4) return "cancelled";
    if (err.code === 5) return "timeout";
    if (err.code === 2) return "manual";
    throw Error("托管启动未完成，请查看官方启动器", { cause: err });
  }
}
module.exports = { target, start };
