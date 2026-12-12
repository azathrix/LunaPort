const path = require("node:path");
const fs = require("node:fs");
const { createHash } = require("node:crypto");
const { promisify } = require("node:util");
const execFile = promisify(require("node:child_process").execFile);
const { compare, file } = require("./catalog.cjs");
const endpoint =
  "https://prod-volcdn-gamestarter.kurogame.xyz/launcher/game/10003_oLNgHF1CESo51DGHN2odtp40e3oI1HfZ/G152/official/index.json";
const globalEndpoint =
  "https://prod-alicdn-gamestarter.kurogame.com/launcher/game/50004_P7xcUZnEr1AXIGON25E6KjpOgTlVrg6e/G153/official/index.json";
const resourceIndex = (id) =>
  id === "wuwa-global" ? globalEndpoint : endpoint;
async function current(id, request = fetch) {
  const r = await request(resourceIndex(id), {
    redirect: "error",
    signal: AbortSignal.timeout(12000),
  });
  if (!r.ok) throw Error("HTTP " + r.status);
  const data = await r.json();
  const remote = data.resourcePacks?.common?.version;
  if (!/^\d+\.\d+\.\d+$/.test(remote)) throw Error("资源版本不可用");
  return { remote, pre: data.predownload?.resourcePacks?.common?.version };
}
async function installed(exe) {
  if (!file(exe)) return;
  const root = path.dirname(exe),
    cache = path.join(root, "launcherDownload", "common");
  const name = "Client/Binaries/Win64/Client-Win64-Shipping.exe";
  const p = path.join(root, name);
  if (!fs.existsSync(cache) || !file(p)) return;
  const size = fs.statSync(p).size;
  const candidates = [];
  for (const version of fs
    .readdirSync(cache)
    .filter((v) => /^\d+\.\d+\.\d+$/.test(v))
    .sort(compare)) {
    const index = path.join(cache, version, "OriginResource.json");
    if (!file(index)) continue;
    const row = JSON.parse(fs.readFileSync(index, "utf8")).resource.find(
      (f) => f.dest === name,
    );
    if (row?.size === size) candidates.push({ version, md5: row.md5 });
  }
  if (!candidates.length) return;
  const h = createHash("md5");
  for await (const b of fs.createReadStream(p)) h.update(b);
  const digest = h.digest("hex");
  const matches = candidates.filter((x) => x.md5 === digest);
  if (matches.length === 1) return matches[0].version;
}
function resourceQuality(root) {
  function metadata(name) {
    const p = path.join(root, name);
    if (!file(p)) return;
    try {
      return JSON.parse(fs.readFileSync(p, "utf8").replace(/^\uFEFF/, ""));
    } catch (err) {
      if (!(err instanceof SyntaxError)) throw err;
      throw Error("鸣潮资源记录损坏，请校验修复游戏");
    }
  }
  const common = metadata("launcherDownloadConfig/common.json")?.version;
  const bundles = metadata("launcherDownloadConfig.json")?.bundles;
  // 旧档位的文件可能仍在磁盘上。月港自行安装的 HD 包没有官方启动器记录。
  const available = [];
  for (const tier of ["HD", "UHD", "SD"]) {
    const dir = path.join(root, "Client", "Content", tier);
    if (!fs.statSync(dir, { throwIfNoEntry: false })?.isDirectory()) continue;
    if (
      !fs
        .readdirSync(dir, { withFileTypes: true })
        .some((f) => f.isFile() && /\.pak$/i.test(f.name))
    )
      continue;
    const quality = tier.toLowerCase();
    const version =
      metadata("launcherDownloadConfig/" + quality + ".json")?.version ||
      bundles?.[tier]?.version;
    if (common && version && version !== common) continue;
    available.push({ quality, version });
  }
  available.sort((a, b) => compare(b.version || "0", a.version || "0"));
  if (!available.length)
    throw Error("找不到与鸣潮当前版本匹配的资源包，请校验修复游戏");
  return available[0].quality;
}

async function launch(exe, run = execFile) {
  if (path.basename(exe).toLowerCase() !== "wuthering waves.exe")
    throw Error("请在游戏设置中定位鸣潮根目录的 Wuthering Waves.exe");
  const quality = resourceQuality(path.dirname(exe));
  // 入口要求 Windows 提权。用 ShellExecute 传参，路径只作为数据传递。
  const ps = path.win32.join(
    process.env.SystemRoot || "C:\\Windows",
    "System32/WindowsPowerShell/v1.0/powershell.exe",
  );
  const command = [
    "$ErrorActionPreference = 'Stop'",
    "$p = New-Object System.Diagnostics.ProcessStartInfo",
    "$p.UseShellExecute = $true",
    "$p.FileName = $env:LUNAPORT_WUWA_EXE",
    "$p.WorkingDirectory = [IO.Path]::GetDirectoryName($p.FileName)",
    "$p.Arguments = $env:LUNAPORT_WUWA_ARGS",
    "[void][Diagnostics.Process]::Start($p)",
  ].join("; ");
  try {
    await run(ps, ["-NoProfile", "-NonInteractive", "-Command", command], {
      windowsHide: true,
      env: {
        ...process.env,
        LUNAPORT_WUWA_EXE: exe,
        LUNAPORT_WUWA_ARGS: "-krqlv=" + quality,
      },
    });
  } catch (err) {
    throw Error(
      "鸣潮启动失败，请检查游戏路径和 Windows 权限（" + err.code + "）",
      { cause: err },
    );
  }
}
module.exports = { current, installed, endpoint, resourceIndex, launch };
