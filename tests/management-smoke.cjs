// Invoked in the disposable smoke profile only. No game or uninstaller is run.
const fs = require("node:fs");
const path = require("node:path");
const { createHash } = require("node:crypto");
module.exports = async (js, app) => {
  const { dialog, shell } = require("electron");
  const askDir = dialog.showOpenDialog,
    ask = dialog.showMessageBox,
    trash = shell.trashItem,
    request = global.fetch;
  const home = app.getPath("userData");
  const call = (op, arg) =>
    js(
      "window.luna.call(" +
        JSON.stringify(op) +
        "," +
        JSON.stringify(arg) +
        ")",
    );
  const id = "silver-global";
  const row = (snapshot) => snapshot.rows.find((x) => x.id === id);
  const snapshot = await call("load", {});
  const root = path.join(home, "gamesDir", "LunaPort-" + id);
  if (
    snapshot.cacheDir === snapshot.gamesDir ||
    !snapshot.cacheDir.startsWith(app.getPath("temp"))
  )
    throw Error("storage defaults");
  let version = "1.0";
  try {
    for (const key of ["gamesDir", "cacheDir"]) {
      const dir = path.join(home, key);
      fs.mkdirSync(dir);
      dialog.showOpenDialog = async () => ({
        canceled: false,
        filePaths: [dir],
      });
      if ((await call("storage", { key }))[key] !== dir)
        throw Error("storage not persisted");
    }
    dialog.showOpenDialog = dialog.showMessageBox = async () => {
      throw Error("unexpected prompt");
    };
    const source = "https://fixture.invalid/game.json";
    global.fetch = async (url, ...args) => {
      if (url === source)
        return Response.json({
          version,
          entry: "game.exe",
          files: [
            {
              path: "game.exe",
              url: "game.exe",
              size: version.length,
              sha256: createHash("sha256").update(version).digest("hex"),
            },
          ],
        });
      if (url === "https://fixture.invalid/game.exe")
        return new Response(version);
      return request(url, ...args);
    };
    await call("add", { id });
    await call("save", { id, name: "Test", source });
    for (version of ["1.0", "1.1"]) {
      await call("check", { ids: [id] });
      if (version === "1.1") {
        const selected = path.join(home, "cacheDir", "LunaPort-" + id);
        fs.writeFileSync(
          path.join(
            selected,
            createHash("sha256").update(version).digest("hex"),
          ),
          "bad",
        );
      }
      const all = await call("all", { ids: [id] });
      if (version === "1.0") {
        if (row(all).job) throw Error("update all installed a missing game");
        await call("download", { id });
      }
      let x;
      for (let i = 0; i < 60; i++) {
        x = row(await call("load", {}));
        if (x.job?.status === "done" || x.job?.status === "error") break;
        await new Promise((r) => setTimeout(r, 50));
      }
      if (version === "1.1") {
        if (x.job?.status !== "error") throw Error("bad cached file accepted");
        const next = path.join(home, "other-cache");
        fs.mkdirSync(next);
        dialog.showOpenDialog = async () => ({
          canceled: false,
          filePaths: [next],
        });
        await call("storage", { key: "cacheDir" });
        dialog.showOpenDialog = dialog.showMessageBox;
        await call("resume", { id });
        for (let i = 0; i < 60; i++) {
          x = row(await call("load", {}));
          if (x.job?.status === "done" || x.job?.status === "error") break;
          await new Promise((r) => setTimeout(r, 50));
        }
        if (!fs.existsSync(path.join(next, "LunaPort-" + id)))
          throw Error("retry used old cache");
      }
      if (
        !x?.managedInstall ||
        x.local !== version ||
        x.packageRoot !== root ||
        fs.readFileSync(x.exe, "utf8") !== version
      )
        throw Error("install/update failed " + x.job?.error);
    }
    dialog.showMessageBox = async () => ({ response: 0 });
    if ((await call("uninstall", { id })) || !fs.existsSync(root))
      throw Error("uninstall cancellation");
    dialog.showMessageBox = async () => ({ response: 1 });
    shell.trashItem = async (p) => {
      if (p !== root) throw Error("unexpected path");
      fs.renameSync(root, path.join(home, "recycled"));
    };
    const after = row(await call("uninstall", { id }));
    if (after.ready || after.source !== source || after.packageRoot)
      throw Error("uninstall state");
    for (const key of ["gamesDir", "cacheDir"]) {
      if ((await call("storage", { key, reset: true }))[key] !== snapshot[key])
        throw Error("reset failed");
    }
  } finally {
    dialog.showOpenDialog = askDir;
    dialog.showMessageBox = ask;
    shell.trashItem = trash;
    global.fetch = request;
  }
};
