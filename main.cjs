const {
  app,
  BrowserWindow,
  ipcMain,
  dialog,
  shell,
  protocol,
  net,
} = require("electron");
const fs = require("node:fs");
const path = require("node:path");
const { pathToFileURL } = require("node:url");
const { randomUUID } = require("node:crypto");
const {
  library,
  games,
  file,
  scan,
  version,
  branches,
  news,
  compare,
} = require("./core/catalog.cjs");
const { url, install, manifest } = require("./core/update.cjs");
const { managedRoot, validateRemoval, detach } = require("./core/manage.cjs");
const { activity, record } = require("./core/library.cjs");
const kuro = require("./core/kuro.cjs");
const { Worker } = require("node:worker_threads");
const { entrypoints } = require("./core/direct.cjs");
const { latest } = require("./site/releases.mjs");
const launcher = require("./core/launcher.cjs");
let candidate,
  updating = false;
const smoke = !app.isPackaged && process.env.LUNAPORT_SMOKE === "1";
const probe = process.argv.includes("--self-test");
if (smoke || probe) {
  const profile = fs.mkdtempSync(path.join(app.getPath("temp"), "lunaport-"));
  app.setPath("userData", profile);
}
const home = app.getPath("userData"),
  db = path.join(home, "library.json");
const roots = "CDEFGHIJKLMNOPQRSTUVWXYZ"
  .split("")
  .map((x) => x + ":/")
  .filter(fs.existsSync)
  .flatMap((r) =>
    ["", "Games", "Game", "游戏", "Program Files", "Program Files (x86)"].map(
      (p) => path.join(r, p),
    ),
  );
let state = {
    items: {},
    auto: true,
    managed: false,
    art: true,
    lang: "zh",
    last: "genshin",
  },
  win,
  locations = {},
  remote = {},
  media = new Map();
const uninstalling = new Set();
const icons = new Map(),
  jobs = new Map(),
  polls = new Map();
let running = false,
  firstCheck = true;
function write() {
  fs.writeFileSync(db + ".new", JSON.stringify(state, null, 2));
  fs.renameSync(db + ".new", db);
}
function send(name, value) {
  if (win && !win.isDestroyed()) win.webContents.send(name, value);
}
function list() {
  return [
    ...library(state, locations),
    ...Object.keys(state.items)
      .filter((k) => k.startsWith("local-"))
      .map((id) => ({
        id,
        custom: true,
        region: "local",
        brand: "本地",
        en: "LOCAL GAME",
        color: "#ade6ff",
      })),
  ];
}
function game(id) {
  const g = list().find((g) => g.id === id);
  if (!g) throw Error("未找到游戏");
  const binding = state.items[id] || {};
  const found = locations[id] || {};
  const exe = binding.exe || found.exe,
    launcher = binding.launcher || found.launcher;
  const local = !file(exe)
    ? undefined
    : binding.directRoot
      ? binding.local
      : g.biz && file(exe)
        ? version(exe)
        : binding.local;
  const info = remote[g.biz || id] || {};
  const actual = binding.directRoot ? local : info.local || local;
  const update =
    !!info.remote &&
    (!actual ? !!binding.source : compare(info.remote, actual) > 0);
  return {
    ...g,
    ...binding,
    exe,
    launcher,
    local,
    ...info,
    local: actual,
    direct: Object.hasOwn(entrypoints, id),
    ...activity(state, id),
    update,
    ready: file(exe),
    official: file(launcher),
  };
}
async function snapshot() {
  const rows = await Promise.all(
    list().map(async ({ id }) => {
      const g = game(id);
      const p = g.ready
        ? g.exe
        : g.official && g.id === "nte"
          ? g.launcher
          : null;
      if (p && !icons.has(p)) {
        try {
          icons.set(
            p,
            (await app.getFileIcon(p, { size: "large" })).toDataURL(),
          );
        } catch (e) {
          console.warn("图标读取失败", e.code);
        }
      }
      let bg = g.bg;
      if (!bg && id === "azur" && g.ready) {
        const cache = path.resolve(
          path.dirname(g.exe),
          "../AppData/MediaCache",
        );
        if (fs.existsSync(cache)) {
          const name = fs
            .readdirSync(cache)
            .filter((f) => /^bg_\d+\.png$/.test(f))
            .sort()
            .pop();
          if (name) bg = path.join(cache, name);
        }
      }
      if (bg && file(bg)) media.set(id, bg);
      else media.delete(id);
      const iconKey = id + "-icon";
      if (file(g.iconPath)) media.set(iconKey, g.iconPath);
      else media.delete(iconKey);
      return {
        ...g,
        managedInstall: !!managedRoot(home, g),
        icon: media.has(iconKey)
          ? "media://local/" + iconKey + "?v=" + fs.statSync(g.iconPath).mtimeMs
          : icons.get(p),
        picture: media.has(id)
          ? "media://local/" + id + "?v=" + fs.statSync(bg).mtimeMs
          : undefined,
        job: jobs.get(id)?.view,
      };
    }),
  );
  return {
    rows,
    available: games
      .filter((x) => !rows.some((r) => r.id === x.id))
      .map(({ id, name, en, brand, color, visual, region }) => ({
        direct: Object.hasOwn(entrypoints, id),
        region,
        visual,
        id,
        name,
        en,
        brand,
        color,
      })),
    reduced: !!state.reduced,
    managed: !!state.managed,
    auto: state.auto,
    art: state.art,
    lang: state.lang,
    last: rows.some((x) => x.id === state.last)
      ? state.last
      : rows[0]?.id || "",
    version: app.getVersion(),
    launcherAuto: state.launcherAuto !== false,
    startupCheck: !smoke && !probe,
  };
}
async function check(ids) {
  let errors = [];
  const members = list().filter((x) => ids.includes(x.id));
  const wuwa = members.some((x) => x.id === "wuwa") && game("wuwa");
  for (const x of games) delete remote[x.biz || x.id];
  for (const id of polls.keys()) delete remote[id];
  polls.clear();
  await Promise.all([
    wuwa &&
      Promise.all([kuro.current(), kuro.installed(wuwa.exe)])
        .then(([data, local]) => {
          remote.wuwa = { ...data, local };
        })
        .catch((e) => errors.push("鸣潮 " + e.message)),
    members.some((x) => x.biz && x.region === "global") &&
      branches(true)
        .then((data) => Object.assign(remote, data))
        .catch((e) => errors.push("HoYoPlay 外服 " + e.message)),
    members.some((x) => x.biz && x.region === "cn") &&
      branches()
        .then((data) => Object.assign(remote, data))
        .catch((e) => errors.push("HoYoPlay " + e.message)),
    ...Object.entries(state.items)
      .filter(([id, b]) => b.source && ids.includes(id))
      .map(async ([id, b]) => {
        try {
          const m = await manifest(b.source);
          if (state.items[id] !== b) return;
          polls.set(id, m);
          remote[id] = { remote: m.version, total: m.total };
        } catch (e) {
          errors.push(b.name + " " + e.message);
        }
      }),
  ]);
  if (firstCheck && state.managed && !smoke && !probe) {
    for (const id of polls.keys())
      if (ids.includes(id) && game(id).update) enqueue(id);
  }
  firstCheck = false;
  return { ...(await snapshot()), errors };
}
function busy(id) {
  return (
    uninstalling.has(id) ||
    !!jobs.get(id)?.controller ||
    ["queued", "running", "paused"].includes(jobs.get(id)?.view.status)
  );
}
const downloadWorker = path.join(
  app.isPackaged
    ? path.join(process.resourcesPath, "app.asar.unpacked")
    : __dirname,
  "core",
  "direct.cjs",
);
function runDirect(id, j) {
  const g = game(id);
  const signal = j.controller.signal;
  return new Promise((resolve, reject) => {
    const worker = new Worker(downloadWorker, {
      workerData: {
        direct: true,
        root: j.root,
        game: {
          id,
          biz: g.biz,
          region: g.region,
          local: g.local,
          exe: g.ready ? g.exe : undefined,
        },
      },
    });
    const stop = () => worker.postMessage("stop");
    signal.addEventListener("abort", stop, { once: true });
    worker.once("error", reject);
    worker.once("exit", () => {
      signal.removeEventListener("abort", stop);
      reject(Error("独立下载任务已结束"));
    });
    worker.on("message", async (msg) => {
      try {
        if (signal.aborted) return;
        if (msg.error) throw Error(msg.error);
        if (msg.meta) {
          const { version, total, count, remaining } = msg.meta;
          j.view.total = total;
          j.view.done = 0;
          j.view.stage = "confirm";
          j.emit();
          if (j.approved !== version) {
            const stats = await fs.promises.statfs(path.dirname(j.root));
            const gb = (n) => (n / 1024 ** 3).toFixed(1) + " GiB";
            if (remaining > stats.bavail * stats.bsize)
              throw Error("磁盘空间不足，还需约 " + gb(remaining));
            if (signal.aborted) return;
            const choice = await dialog.showMessageBox(win, {
              type: "question",
              message:
                g.name +
                " · " +
                (g.region === "global" ? "外服" : "国服") +
                " " +
                version +
                " 独立安装（实验性）",
              detail: [
                "清单共 " + count + " 个文件，完整大小 " + gb(total) + "。",
                g.id === "wuwa"
                  ? "高清 HD 资源"
                  : g.id === "hi3"
                    ? "游戏本体及 ASB 资源"
                    : "游戏本体及中文语音",
                j.root,
                "校验并复用匹配的本地文件，其余从官方 CDN 下载。不会删除旧版本。请先退出游戏，完成后手动启动。",
              ].join("\n"),
              buttons: ["取消", "开始下载"],
              defaultId: 0,
              cancelId: 0,
            });
            if (signal.aborted) return;
            if (choice.response !== 1) {
              j.view.status = "cancelled";
              j.view.stage = "";
              stop();
              resolve();
              return;
            }
            j.approved = version;
          }
          j.view.stage = "install";
          j.emit();
          worker.postMessage("install");
        } else if (msg.exe) {
          assertExe(msg.exe);
          const prev = state.items[id];
          state.items[id] = {
            ...prev,
            exe: msg.exe,
            local: msg.version,
            directRoot: j.root,
            originalExe: prev?.originalExe || g.exe,
          };
          try {
            write();
          } catch (e) {
            if (prev) state.items[id] = prev;
            else delete state.items[id];
            throw e;
          }
          delete remote[g.biz || id];
          j.view.stage = "";
          j.view.status = "done";
          resolve();
        } else if (msg.done !== undefined) {
          j.view.done = msg.done;
          j.emit();
        }
      } catch (e) {
        stop();
        reject(e);
      }
    });
  });
}
async function pump() {
  if (running) return;
  running = true;
  try {
    for (;;) {
      const next = [...jobs].find(([, j]) => j.view.status === "queued");
      if (!next) break;
      const [id, j] = next;
      j.controller = new AbortController();
      j.view.status = "running";
      j.emit();
      let last = 0;
      try {
        if (j.root) {
          j.view.stage = "manifest";
          j.emit();
          await runDirect(id, j);
          continue;
        }
        const b = state.items[id];
        const exe = await install(
          path.join(home, "packages", id),
          j.m,
          b.local,
          j.controller.signal,
          (n) => {
            j.view.done = n;
            if (Date.now() - last > 200) {
              last = Date.now();
              j.emit();
            }
          },
        );
        j.controller.signal.throwIfAborted();
        state.items[id] = { ...b, exe, local: j.m.version };
        write();
        j.view.status = "done";
      } catch (e) {
        if (!j.controller.signal.aborted) {
          j.view.status = "error";
          j.view.error = e.message;
        }
      } finally {
        j.controller = null;
        j.emit();
      }
    }
  } finally {
    running = false;
  }
}
function enqueue(id, root) {
  const m = root ? { total: 1 } : polls.get(id);
  if (!m || busy(id)) return;
  const j = {
    m,
    root,
    view: { status: "queued", done: 0, total: m.total },
    emit: () => send("progress", { id, ...j.view }),
  };
  jobs.set(id, j);
  j.emit();
  void pump();
}
const pick = async (extensions) =>
  (
    await dialog.showOpenDialog(win, {
      properties: ["openFile"],
      filters: [{ name: extensions.join(", "), extensions }],
    })
  ).filePaths[0];
function text(s) {
  return typeof s === "string" ? s.trim().slice(0, 2048) : "";
}
function assertExe(p) {
  if (!/^[a-z]:\\.+\.exe$/i.test(p) || !file(p))
    throw Error("请选择有效的本地 EXE");
}
async function handle(action, a = {}) {
  if (action === "window") {
    if (a === "min") win.minimize();
    if (a === "max") win.isMaximized() ? win.unmaximize() : win.maximize();
    if (a === "close") win.close();
    return;
  }
  if (action === "launcherCheck" || action === "launcherDownload") {
    if (updating) throw Error("Update in progress");
    updating = true;
    try {
      const request = (url, options) => net.fetch(url, options);
      if (action === "launcherCheck") {
        candidate = null;
        candidate = await latest(request, app.getVersion());
        return candidate?.version || "";
      }
      if (!candidate || candidate.version !== a.version)
        throw Error("Check again");
      const dest = await launcher.download(
        candidate,
        app.getPath("downloads"),
        request,
        (percent) => send("launcherProgress", percent),
      );
      shell.showItemInFolder(dest);
      return "saved";
    } catch (err) {
      if (err.code === "EEXIST") return "exists";
      throw err;
    } finally {
      updating = false;
    }
  }
  if (action === "load") return snapshot();
  if (action === "check") return check(a.ids);
  if (action === "scan") {
    locations = scan(roots);
    return snapshot();
  }
  if (action === "add") {
    if (!games.some((x) => x.id === a.id)) throw Error("未知游戏");
    state.membership ??= {};
    state.membership[a.id] = true;
    state.last = a.id;
    write();
    return snapshot();
  }
  if (action === "prefs") {
    state.reduced = !!a.reduced;
    state.managed = !!a.managed;
    state.auto = !!a.auto;
    state.launcherAuto = !!a.launcherAuto;
    state.lang = a.lang === "en" ? "en" : "zh";
    state.art = !!a.art;
    write();
    return snapshot();
  }
  if (action === "pick")
    return pick(
      a === "iconPath"
        ? ["png", "jpg", "jpeg", "webp", "ico"]
        : a === "bg"
          ? ["png", "jpg", "jpeg", "webp", "webm", "mp4"]
          : ["exe"],
    );
  if (action === "import") {
    const p = await pick(["json"]);
    if (!p) return;
    if (fs.statSync(p).size > 64000) throw Error("配置过大");
    const d = JSON.parse(fs.readFileSync(p, "utf8").replace(/^\uFEFF/, ""));
    return { name: text(d.name), source: text(d.source) };
  }
  if (action === "save") {
    const id = a.id || "local-" + randomUUID();
    const old = a.id ? game(id) : {};
    if (busy(id)) throw Error("请先取消下载");
    const b = { bg: text(a.bg), name: text(a.name).slice(0, 60) };
    for (const k of ["exe", "launcher"])
      if (text(a[k]) !== locations[id]?.[k] && text(a[k])) b[k] = text(a[k]);
    if (text(a.exe) && !old.custom && a.id) {
      const other = id.endsWith("-global") ? id.slice(0, -7) : id + "-global";
      const sibling = state.items[other]?.exe || locations[other]?.exe;
      if (
        sibling &&
        state.membership?.[other] !== false &&
        !path.relative(sibling, text(a.exe))
      )
        throw Error("国服和外服不能绑定同一个游戏程序，请先移除误识别的条目");
    }
    if (!b.name) throw Error("请填写游戏名称");
    for (const p of [b.exe, b.launcher]) if (p) assertExe(p);
    if (
      b.bg &&
      (!/^[a-z]:\\.+\.(png|jpe?g|webp|webm|mp4)$/i.test(b.bg) || !file(b.bg))
    )
      throw Error("背景路径无效");
    if (old.directRoot && b.exe === old.exe)
      Object.assign(b, {
        directRoot: old.directRoot,
        local: old.local,
        originalExe: old.originalExe,
      });
    if (id === "wuwa") delete remote.wuwa;
    if (!a.id || old.custom) {
      if (a.iconPath) {
        b.iconPath = text(a.iconPath);
        if (
          !/^[a-z]:\\.+\.(png|jpe?g|webp|ico)$/i.test(b.iconPath) ||
          !file(b.iconPath)
        )
          throw Error("图标路径无效");
      }
      if (a.source) b.source = url(a.source);
      if (!b.exe && !b.launcher && !b.source)
        throw Error("请选择程序或填写清单");
      if (old.source === b.source && old.exe === b.exe) b.local = old.local;
      delete remote[id];
      polls.delete(id);
      jobs.delete(id);
    }
    state.items[id] = b;
    state.last = id;
    write();
    return snapshot();
  }
  if (action === "officialAll") {
    const groups = new Map();
    for (const x of list()
      .map((x) => game(x.id))
      .filter(
        (x) =>
          a.ids?.includes(x.id) &&
          x.official &&
          !x.custom &&
          (!x.local || x.update),
      )) {
      if (!groups.has(x.launcher)) groups.set(x.launcher, []);
      groups
        .get(x.launcher)
        .push(x.name + (x.region === "global" ? " · 外服" : " · 国服"));
    }
    if (!groups.size) return;
    const detail = [...groups]
      .map(([p, n]) => n.join("、") + "\n" + p)
      .join("\n\n");
    const ok = await dialog.showMessageBox(win, {
      type: "question",
      message: "打开这些官方启动器并手动确认更新？",
      detail,
      buttons: ["取消", "打开"],
      defaultId: 0,
      cancelId: 0,
    });
    if (ok.response === 1)
      for (const p of groups.keys()) {
        assertExe(p);
        const error = await shell.openPath(p);
        if (error) throw Error(error);
      }
    return;
  }
  if (action === "all") {
    const ids = a.ids;
    for (const id of polls.keys())
      if (ids.includes(id) && game(id).update) enqueue(id);
    return snapshot();
  }
  const g = game(a.id),
    id = g.id;
  switch (action) {
    case "locate": {
      if (busy(id)) throw Error("请先完成或取消下载");
      const expected =
        entrypoints[id] ||
        (games.find((x) => x.id === id)?.exe || "").split("/").pop();
      const result = await dialog.showOpenDialog(win, {
        title:
          "定位 " +
          g.name +
          (g.custom ? "" : g.region === "global" ? " · 外服" : " · 国服") +
          (expected ? " — " + expected : ""),
        filters: [{ name: expected || "游戏程序", extensions: ["exe"] }],
        properties: ["openFile"],
      });
      if (result.canceled) return;
      const exe = result.filePaths[0];
      if (game(id).ready) throw Error("游戏已安装，重新定位请在游戏设置中操作");
      if (
        expected &&
        path.basename(exe).toLowerCase() !== expected.toLowerCase()
      ) {
        const ok = await dialog.showMessageBox(win, {
          type: "warning",
          message: "所选文件与预期的 " + expected + " 不同，仍要绑定？",
          detail: exe,
          buttons: ["取消", "确认绑定"],
          cancelId: 0,
          defaultId: 0,
        });
        if (ok.response !== 1) return;
      }
      return handle("save", {
        ...state.items[id],
        id,
        name: g.name,
        exe,
        launcher: g.official ? g.launcher : undefined,
      });
    }
    case "uninstall": {
      if (busy(id)) throw Error("请先完成或取消下载");
      if (!g.ready) throw Error("游戏文件不存在，请重新定位");
      const root = managedRoot(home, g);
      if (!root) {
        await shell.openExternal("ms-settings:appsfeatures");
        return "system";
      }
      const binding = state.items[id];
      const validate = () =>
        validateRemoval(home, g, [
          process.execPath,
          process.env.PORTABLE_EXECUTABLE_FILE,
          ...Object.entries(state.items).flatMap(([key, b]) => [
            ...(key === id ? [] : [b.exe, b.directRoot, b.originalExe]),
            b.launcher,
            b.bg,
            b.iconPath,
          ]),
          ...Object.values(locations).flatMap((x) => [x.exe, x.launcher]),
        ]);
      uninstalling.add(id);
      try {
        validate();
        const result = await dialog.showMessageBox(win, {
          type: "warning",
          message:
            "卸载 " +
            g.name +
            (g.custom ? "" : g.region === "global" ? " · 外服" : " · 国服") +
            "？",
          detail:
            "请先退出游戏并备份存档。将以下专用目录整体移到回收站，包含全部版本、缓存和目录内的存档。保留游戏库条目和原安装。\n\n" +
            root,
          buttons: ["取消", "卸载游戏"],
          defaultId: 0,
          cancelId: 0,
        });
        if (result.response !== 1) return;
        await shell.trashItem(validate());
        state.items[id] = detach(binding);
        jobs.delete(id);
        delete remote[g.biz || id];
        polls.delete(id);
        write();
      } finally {
        uninstalling.delete(id);
      }
      break;
    }
    case "select":
      state.last = id;
      write();
      return;
    case "news":
      return g.gameId ? news(g.gameId) : [];
    case "site":
      return shell.openExternal(url(g.site));
    case "post": {
      const p = new URL(url(a.link));
      if (!/(^|\.)(mihoyo\.com|miyoushe\.com)$/.test(p.hostname))
        throw Error("不支持的公告地址");
      return shell.openExternal(p.href);
    }
    case "folder":
      if (!g.ready && !g.official) throw Error("请先定位游戏");
      return shell.showItemInFolder(g.ready ? g.exe : g.launcher);
    case "start": {
      if (busy(id)) throw Error("请先完成或取消更新");
      const p = a.official ? g.launcher : g.exe;
      assertExe(p);
      const ok = await dialog.showMessageBox(win, {
        type: "question",
        message:
          "启动 " +
          g.name +
          (g.custom ? "" : g.region === "global" ? " · 外服" : " · 国服") +
          "？",
        detail: p,
        buttons: ["取消", "启动"],
        defaultId: 0,
        cancelId: 0,
      });
      if (ok.response === 1) {
        const error = await shell.openPath(p);
        if (error) throw Error(error);
        if (!a.official) {
          const usage = record(state, id, "launch");
          write();
          return usage;
        }
        return true;
      }
      return false;
    }
    case "export": {
      const p = (
        await dialog.showSaveDialog(win, {
          defaultPath: "game.json",
          filters: [{ name: "JSON", extensions: ["json"] }],
        })
      ).filePath;
      if (p && /\.json$/i.test(p))
        fs.writeFileSync(
          p,
          JSON.stringify({ name: g.name, source: g.source }, null, 2),
        );
      return;
    }
    case "remove":
      if (busy(id)) throw Error("无法移除，请检查下载任务");
      media.delete(id + "-icon");
      media.delete(id);
      if (g.custom) {
        delete state.items[id];
        if (state.activity) delete state.activity[id];
      } else {
        state.membership ??= {};
        state.membership[id] = false;
      }
      delete remote[id];
      polls.delete(id);
      jobs.delete(id);
      if (state.last === id) state.last = list()[0]?.id || "";
      write();
      break;
    case "direct": {
      if (!g.direct || busy(id)) throw Error("当前无法独立安装");
      let root = g.directRoot;
      if (!root) {
        const target = await dialog.showOpenDialog(win, {
          title: "选择独立安装父目录，月港会新建专用子目录",
          properties: ["openDirectory", "createDirectory"],
        });
        if (target.canceled) return;
        const parent = target.filePaths[0];
        if (!/^[a-z]:\\/i.test(parent)) throw Error("请选择本地磁盘");
        if (g.ready) {
          const rel = path.relative(path.dirname(g.exe), parent);
          if (!rel || (!rel.startsWith("..") && !path.isAbsolute(rel)))
            throw Error("请在现有游戏目录之外选择位置");
        }
        root = path.join(parent, "LunaPort-" + id);
      }
      enqueue(id, root);
      break;
    }
    case "download":
      if (!polls.has(id)) throw Error("请先检查更新");
      enqueue(id);
      break;
    case "pause":
    case "cancel":
    case "resume": {
      if (uninstalling.has(id)) throw Error("正在卸载");
      const j = jobs.get(id);
      if (!j) break;
      if (action === "cancel" && j.view.status === "error")
        j.view.status = "cancelled";
      if (action === "resume") {
        if (j.view.status === "paused" || j.view.status === "error") {
          j.view.status = "queued";
          delete j.view.error;
          void pump();
        }
      } else if (busy(id)) {
        j.view.status = action === "pause" ? "paused" : "cancelled";
        j.controller?.abort();
      }
      j.emit();
      break;
    }
    default:
      throw Error("未知操作");
  }
  return snapshot();
}
if (!app.requestSingleInstanceLock()) app.quit();
else
  app.whenReady().then(() => {
    if (file(db)) state = JSON.parse(fs.readFileSync(db, "utf8"));
    locations = scan(smoke && process.env.LUNAPORT_EMPTY === "1" ? [] : roots);
    protocol.handle("media", (req) => {
      const p = media.get(new URL(req.url).pathname.slice(1));
      return p
        ? net.fetch(pathToFileURL(p).href, { headers: req.headers })
        : new Response(null, { status: 404 });
    });
    win = new BrowserWindow({
      icon: path.join(__dirname, "dist/avatar.png"),
      width: 1280,
      height: 760,
      minWidth: 960,
      minHeight: 620,
      frame: false,
      show: !smoke && !probe,
      backgroundColor: "#101627",
      webPreferences: {
        backgroundThrottling: !(smoke || probe),
        preload: path.join(__dirname, "preload.cjs"),
        contextIsolation: true,
        sandbox: true,
        nodeIntegration: false,
      },
    });
    win.webContents.setWindowOpenHandler(() => ({ action: "deny" }));
    win.webContents.on("will-navigate", (e) => e.preventDefault());
    ipcMain.handle("call", (e, ...args) => {
      if (e.senderFrame !== win.webContents.mainFrame) throw Error("非法来源");
      return handle(...args);
    });
    app.on("second-instance", () => {
      win.restore();
      win.focus();
    });
    if (probe) {
      const timeout = setTimeout(() => app.exit(2), 30000);
      ipcMain.once("ready-test", (e, count) => {
        const testWorker = new Worker(downloadWorker);
        testWorker.on("error", () => app.exit(4));
        testWorker.once("exit", (code) => {
          clearTimeout(timeout);
          app.exit(code || (count === games.length ? 0 : 3));
        });
      });
    }
    win.loadFile("dist/index.html");
    if (smoke) require("./tests/smoke.cjs")(win, app);
  });
app.on("window-all-closed", () => app.quit());
