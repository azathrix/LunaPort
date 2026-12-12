const fs = require("node:fs/promises");
const path = require("node:path");
const { spawn } = require("node:child_process");
const { existsSync } = require("node:fs");
const { setTimeout: delay } = require("node:timers/promises");
const { download } = require("./launcher.cjs");

async function handoff(current, next, hash, home) {
  // NSIS removes process.resourcesPath during shutdown, so run a private copy.
  const name = "LunaPortUpdater.exe";
  const helper = path.join(home, name);
  const tmp = helper + "." + process.pid;
  await fs.copyFile(
    path.join(process.resourcesPath, name),
    tmp,
    fs.constants.COPYFILE_EXCL,
  );
  try {
    await fs.rename(tmp, helper);
  } finally {
    await fs.rm(tmp, { force: true });
  }
  const child = spawn(helper, [current, next, hash, String(process.ppid)], {
    cwd: home,
    windowsHide: true,
    detached: true,
    stdio: "ignore",
  });
  // Don't close the app before the helper verifies both files and the live wrapper.
  const ready = path.join(path.dirname(next), "ready");
  let failed = false;
  child.once("error", () => (failed = true));
  for (let i = 0; i < 300; i++) {
    if (failed || child.exitCode !== null || child.signalCode) break;
    if (existsSync(ready)) {
      child.unref();
      return;
    }
    await delay(100);
  }
  if (!failed && child.exitCode === null) child.kill();
  throw Error("Restart unavailable");
}

async function upgrade(app, release, request, progress) {
  const current = app.isPackaged && process.env.PORTABLE_EXECUTABLE_FILE;
  if (!current) {
    // An unpacked build has no portable wrapper to replace.
    const dest = await download(
      release,
      app.getPath("downloads"),
      request,
      progress,
    );
    app.relaunch({ execPath: dest, args: [] });
    return;
  }
  const dir = await fs.mkdtemp(path.join(path.dirname(current), ".lunaport-"));
  let next;
  try {
    next = await download(release, dir, request, progress);
    await handoff(current, next, release.hash, app.getPath("userData"));
  } catch (error) {
    if (next) await fs.unlink(next);
    await fs.rmdir(dir);
    throw error;
  }
}
module.exports = { upgrade };
