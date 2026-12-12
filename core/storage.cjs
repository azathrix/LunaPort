const fs = require("node:fs");
const path = require("node:path");
const { randomUUID } = require("node:crypto");

function inside(root, child) {
  const p = path.relative(root, child);
  return p !== ".." && !p.startsWith(".." + path.sep) && !path.isAbsolute(p);
}
function pathsFor(game, dirs, home) {
  // Existing installations stay on their original drive when settings change.
  const legacy = path.join(home, "packages", game.id);
  const root =
    game.directRoot ||
    game.packageRoot ||
    (game.source && fs.existsSync(legacy)
      ? legacy
      : path.join(dirs.gamesDir, "LunaPort-" + game.id));
  const cache = path.join(dirs.cacheDir, "LunaPort-" + game.id);
  if (inside(root, cache) || inside(cache, root))
    throw Error("游戏和缓存目录不能重叠，请在设置中更改");
  if (game.ready && !game.directRoot && !game.packageRoot && root !== legacy) {
    const old = path.dirname(game.exe);
    if (
      inside(old, root) ||
      inside(root, old) ||
      inside(old, cache) ||
      inside(cache, old)
    )
      throw Error("安装或缓存位置与原游戏冲突，请在设置中更改");
  }
  return { root, cache };
}
function prepare(dir) {
  fs.mkdirSync(dir, { recursive: true });
  if (fs.lstatSync(dir).isSymbolicLink())
    throw Error("游戏和缓存子目录不能是链接");
  fs.accessSync(dir, fs.constants.W_OK);
}
function space(root, cache, remaining, largest) {
  const free = (p) => {
    const s = fs.statfsSync(p);
    return s.bavail * s.bsize;
  };
  const same = fs.statSync(root).dev === fs.statSync(cache).dev;
  for (const [p, n, label] of [
    [root, remaining, "安装"],
    [cache, same ? 0 : largest, "缓存"],
  ]) {
    const available = free(p);
    if (n > available)
      throw Error(
        label +
          "盘空间不足，还差 " +
          ((n - available) / 1024 ** 3).toFixed(2) +
          " GiB，请在设置中更改目录",
      );
  }
}
function checkPart(part) {
  const stat = fs.lstatSync(part, { throwIfNoEntry: false });
  if (stat && (!stat.isFile() || stat.nlink !== 1)) throw Error("缓存文件异常");
}
// A cross-volume move needs a verified sibling file before the atomic rename.
async function publish(part, dest, signal, verify, move = fs.promises.rename) {
  signal.throwIfAborted();
  try {
    await move(part, dest);
    return;
  } catch (e) {
    if (e.code !== "EXDEV") throw e;
  }
  const temp = dest + "." + randomUUID() + ".tmp";
  try {
    await fs.promises.copyFile(part, temp, fs.constants.COPYFILE_EXCL);
    if (!(await verify(temp))) throw Error("跨盘复制校验失败");
    signal.throwIfAborted();
    await fs.promises.rename(temp, dest);
    await fs.promises.unlink(part);
  } finally {
    await fs.promises.rm(temp, { force: true });
  }
}
module.exports = { pathsFor, prepare, space, publish, checkPart };
