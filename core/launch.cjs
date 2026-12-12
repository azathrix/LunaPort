const path = require("node:path");
const { promisify } = require("node:util");
const execFile = promisify(require("node:child_process").execFile);
const { versionedExe, file } = require("./catalog.cjs");

function officialEntry({ id, exe, launcher, source }) {
  if (source) return;
  const name = path.basename(exe || "").toLowerCase();
  if (
    id === "nte" &&
    (!name || name === "htgame.exe" || name === "ntelauncher.exe")
  ) {
    const entry = name === "ntelauncher.exe" ? exe : launcher;
    return {
      exe:
        path.basename(entry || "").toLowerCase() === "ntelauncher.exe"
          ? entry
          : undefined,
      args: "",
      error: "异环无法直接启动 HTGame.exe，请在游戏设置中定位 NTELauncher.exe",
    };
  }
  if (
    id === "endfield" &&
    (name === "endfield.exe" || name === "launcher.exe")
  ) {
    const entry = name === "launcher.exe" ? exe : launcher;
    return {
      exe:
        path.basename(entry || "").toLowerCase() === "launcher.exe"
          ? entry
          : undefined,
      args: "--game=Endfield --reason=4",
      error: "请在游戏设置中定位鹰角启动器 Launcher.exe",
    };
  }
  if (id === "calabiyau" && name === "calabiyau.exe") {
    const dir = path.dirname(exe);
    return {
      exe:
        path.basename(dir).toLowerCase() === "calabiyaugame"
          ? path.resolve(dir, "../../CalabiYau.exe")
          : exe,
      args: "",
      error: "请定位卡拉彼丘安装根目录的 CalabiYau.exe",
    };
  }
}

// Only built-in CN clients get fixed launch options. Never interpret a manifest as a command line.
function plan(game) {
  const { id, exe, launcher, source } = game;
  const official = officialEntry(game);
  if (official) {
    if (!file(official.exe)) throw Error(official.error);
    return { exe: official.exe, args: official.args, official: true };
  }
  if (source) return;
  const name = path.basename(exe || "").toLowerCase();
  if (id === "azur" && name === "azurpromilia.exe")
    return { exe, args: "-dx11 -start=azurpromilia_launcher" };
  if (id === "yysls" && name === "yysls.exe")
    return { exe, args: "--launch-type=launcher" };
  if (id === "nikki") {
    const root =
      name === "launcher.exe"
        ? path.dirname(exe)
        : name === "xstarter.exe"
          ? path.dirname(path.dirname(exe))
          : name === "x6game-win64-shipping.exe"
            ? path.resolve(path.dirname(exe), "../../../..")
            : undefined;
    if (!root) return;
    const roots = [root];
    if (
      name === "x6game-win64-shipping.exe" &&
      launcher &&
      /^launcher\.exe$/i.test(path.basename(launcher))
    )
      roots.push(path.dirname(launcher));
    for (const cwd of new Set(roots)) {
      if (!file(path.join(cwd, "launcher.exe"))) continue;
      const starter = versionedExe(cwd, "xstarter.exe");
      if (starter) return { exe: starter, args: "-skiplauncher", cwd };
    }
    throw Error(
      "未找到无限暖暖的 xstarter.exe，请在游戏设置中定位官方 launcher.exe",
    );
  }
}

async function execute({ exe, args, cwd = path.dirname(exe) }, run = execFile) {
  // 入口要求 Windows 提权。用 ShellExecute 传参，路径只作为数据传递。
  const ps = path.win32.join(
    process.env.SystemRoot || "C:\\Windows",
    "System32/WindowsPowerShell/v1.0/powershell.exe",
  );
  const command = [
    "$ErrorActionPreference = 'Stop'",
    "$p = New-Object System.Diagnostics.ProcessStartInfo",
    "$p.UseShellExecute = $true",
    "$p.FileName = $env:LUNAPORT_GAME_EXE",
    "$p.WorkingDirectory = $env:LUNAPORT_GAME_CWD",
    "$p.Arguments = $env:LUNAPORT_GAME_ARGS",
    "[void][Diagnostics.Process]::Start($p)",
  ].join("; ");
  try {
    await run(ps, ["-NoProfile", "-NonInteractive", "-Command", command], {
      windowsHide: true,
      env: {
        ...process.env,
        LUNAPORT_GAME_EXE: exe,
        LUNAPORT_GAME_ARGS: args,
        LUNAPORT_GAME_CWD: cwd,
      },
    });
  } catch (err) {
    throw Error("启动失败，请检查游戏路径和 Windows 权限（" + err.code + "）", {
      cause: err,
    });
  }
}
module.exports = { execute, plan, officialEntry };
