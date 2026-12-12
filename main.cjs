const {
  app,
  BrowserWindow,
  Menu,
  Tray,
  nativeImage,
  ipcMain,
  dialog,
  shell,
  protocol,
  net,
  session,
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
  compare,
} = require("./core/catalog.cjs");
const { feed, postAllowed } = require("./core/feed.cjs");
const { url, install, manifest } = require("./core/update.cjs");
const { managedRoot, validateRemoval, detach } = require("./core/manage.cjs");
const { activity, record } = require("./core/library.cjs");
const kuro = require("./core/kuro.cjs");
const helper = require("./core/assist.cjs");
const launch = require("./core/launch.cjs");
const { Worker } = require("node:worker_threads");
const { entrypoints } = require("./core/direct.cjs");
const { normalize, network } = require("./core/network.cjs");
const { pathsFor } = require("./core/storage.cjs");
const { checkLauncher } = require("./core/release-page.cjs");
const launcher = require("./core/launcher.cjs");
const { upgrade } = require("./core/restart.cjs");
let candidate,
  updating = false,
  installingLauncher = false;
const smoke = !app.isPackaged && process.env.LUNAPORT_SMOKE === "1";
const probe = process.argv.includes("--self-test");
if (smoke || probe) {
  const profile = fs.mkdtempSync(path.join(app.getPath("temp"), "lunaport-"));
  app.setPath("userData", profile);
}
const home = app.getPath("userData"),
  db = path.join(home, "library.json");
const defaults = {
  gamesDir: path.join(app.getPath("home"), "Games", "LunaPort"),
  cacheDir: path.join(app.getPath("temp"), "LunaPort", "Downloads"),
};
const proxies = () => normalize(state.proxies);
const resolveProxy = (url) => session.defaultSession.resolveProxy(url);
async function routed(scope, fn) {
  const route = network(proxies()[scope], resolveProxy);
  try {
    return await fn(route.request);
  } finally {
    void route.close();
  }
}
async function launcherRequest(config) {
  const ses = session.fromPartition("lunaport-updates", { cache: false });
  launcher.configureSession(ses);
  await ses.setProxy(
    config.mode === "custom"
      ? { mode: "fixed_servers", proxyRules: config.address }
      : { mode: config.mode },
  );
  await ses.closeAllConnections();
  return (url, options) =>
    ses.fetch(url, { ...options, credentials: "omit", cache: "no-store" });
}
function storage() {
  return {
    gamesDir: state.gamesDir || defaults.gamesDir,
    cacheDir: state.cacheDir || defaults.cacheDir,
  };
}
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
  tray,
  locations = {},
  remote = {},
  media = new Map();
const uninstalling = new Set();
let assisting;
const assistDir = app.isPackaged
  ? process.resourcesPath
  : path.join(__dirname, "work");
const assistExe = path.join(assistDir, "LunaPortLaunchAssist.exe");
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
function removeTray() {
  tray?.destroy();
  tray = undefined;
}
function showLauncher() {
  if (!win || win.isDestroyed()) return;
  if (win.isMinimized()) win.restore();
  win.show();
  win.focus();
  removeTray();
}
function hideToTray() {
  if (!win || win.isDestroyed() || tray) return;
  try {
    const icon = nativeImage.createFromPath(
      path.join(__dirname, "dist/avatar.png"),
    );
    if (icon.isEmpty()) throw Error("托盘图标不可用");
    tray = new Tray(icon.resize({ width: 32, height: 32 }));
    const en = state.lang === "en";
    tray.setToolTip("LunaPort v" + app.getVersion());
    tray.on("click", showLauncher);
    tray.setContextMenu(
      Menu.buildFromTemplate([
        { label: en ? "Open LunaPort" : "打开月港", click: showLauncher },
        { type: "separator" },
        { label: en ? "Quit" : "退出月港", click: () => app.quit() },
      ]),
    );
    win.hide();
  } catch (error) {
    removeTray();
    console.warn("托盘不可用，改为最小化", error.message);
    if (!win.isMinimized()) win.minimize();
  }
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
  const launchInfo = { id, exe, launcher, source: binding.source };
  const canAssist = !!helper.target(launchInfo);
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
    canAssist,
    launcherOnly:
      !(canAssist && binding.assist) &&
      file(launch.officialEntry(launchInfo)?.exe),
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
      if (p && (!state.art || !g.visual) && !icons.has(p)) {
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
    ...storage(),
    proxies: proxies(),
    version: app.getVersion(),
    launcherAuto: state.launcherAuto !== false,
    trayOnLaunch: state.trayOnLaunch !== false,
    startupCheck: !smoke && !probe,
  };
}
async function check(ids) {
  let errors = [];
  const members = list().filter((x) => ids.includes(x.id));
  const waves = members.filter((x) => ["wuwa", "wuwa-global"].includes(x.id));
  for (const x of games) delete remote[x.biz || x.id];
  for (const id of polls.keys()) delete remote[id];
  polls.clear();
  await Promise.all([
    ...waves.map(({ id }) => {
      const row = game(id);
      return Promise.all([
        routed(row.region, (request) => kuro.current(id, request)),
        row.directRoot ? undefined : kuro.installed(row.exe),
      ])
        .then(([data, local]) => {
          if (state.items[id]?.directRoot || game(id).exe !== row.exe)
            local = undefined;
          remote[id] = { ...data, local };
        })
        .catch((e) =>
          errors.push((id === "wuwa" ? "鸣潮国服 " : "鸣潮外服 ") + e.message),
        );
    }),
    members.some((x) => x.biz && x.region === "global") &&
      routed("global", (request) => branches(true, request))
        .then((data) => Object.assign(remote, data))
        .catch((e) => errors.push("HoYoPlay 外服 " + e.message)),
    members.some((x) => x.biz && x.region === "cn") &&
      routed("cn", (request) => branches(false, request))
        .then((data) => Object.assign(remote, data))
        .catch((e) => errors.push("HoYoPlay " + e.message)),
    ...Object.entries(state.items)
      .filter(([id, b]) => b.source && ids.includes(id))
      .map(async ([id, b]) => {
        try {
          const m = await routed(game(id).region, (request) =>
            manifest(b.source, request),
          );
          if (state.items[id] !== b) return;
          polls.set(id, m);
          remote[id] = { remote: m.version, total: m.total };
        } catch (e) {
          errors.push(b.name + " " + e.message);
        }
      }),
  ]);
  if (firstCheck && state.managed && !smoke && !probe && !installingLauncher) {
    for (const id of polls.keys())
      if (ids.includes(id) && game(id).ready && game(id).update) enqueue(id);
  }
  firstCheck = false;
  return { ...(await snapshot()), errors };
}
function busy(id) {
  return (
    id === assisting ||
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
        proxy: proxies()[g.region],
        root: j.root,
        cache: j.cache,
        game: {
          id,
          biz: g.biz,
          branchId: g.branchId,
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
      reject(Error("下载任务已结束"));
    });
    worker.on("message", async (msg) => {
      try {
        if (msg.resolve && msg.port) {
          try {
            msg.port.postMessage(await resolveProxy(msg.resolve));
          } catch {
            msg.port.postMessage(null);
          } finally {
            msg.port.close();
          }
          return;
        }
        if (signal.aborted) return;
        if (msg.error) throw Error(msg.error);
        if (msg.meta) {
          j.view.total = msg.meta.total;
          j.view.done = 0;
          j.view.stage = "install";
          j.emit();
        } else if (msg.exe) {
          assertExe(msg.exe);
          const prev = state.items[id];
          state.items[id] = {
            ...prev,
            exe: msg.exe,
            local: msg.version,
            directRoot: j.root,
            originalExe: prev?.directRoot
              ? prev.originalExe
              : g.ready
                ? g.exe
                : undefined,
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
        if (j.direct) {
          j.view.stage = "manifest";
          j.emit();
          await runDirect(id, j);
          continue;
        }
        const b = state.items[id];
        const exe = await routed(game(id).region, (request) =>
          install(
            j.root,
            j.m,
            file(b.exe) ? b.local : undefined,
            j.controller.signal,
            (n) => {
              j.view.done = n;
              if (Date.now() - last > 200) {
                last = Date.now();
                j.emit();
              }
            },
            request,
            j.cache,
          ),
        );
        j.controller.signal.throwIfAborted();
        state.items[id] = {
          ...b,
          exe,
          local: j.m.version,
          packageRoot: j.root,
          originalExe:
            b.packageRoot || managedRoot(home, game(id))
              ? b.originalExe
              : b.exe,
        };
        try {
          write();
        } catch (e) {
          state.items[id] = b;
          throw e;
        }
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
function enqueue(id) {
  const g = game(id);
  const m = g.direct ? { total: 1 } : polls.get(id);
  if (!m || busy(id)) return;
  const { root, cache } = pathsFor(g, storage(), home);
  const j = {
    m,
    root,
    cache,
    direct: g.direct,
    view: { status: "queued", done: 0, total: m.total, root },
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
  if (
    installingLauncher &&
    ["download", "all", "resume", "uninstall", "start"].includes(action)
  )
    throw Error("月港正在更新，请稍后再试");
  if (action === "proxies") {
    const value = normalize(a);
    state.proxies = value;
    write();
    return value;
  }
  if (action === "project") {
    if (a === "github")
      return shell.openExternal("https://github.com/azathrix/LunaPort");
    if (a === "website")
      return shell.openExternal("https://azathrix.github.io/LunaPort/");
    throw Error("未知链接");
  }
  if (action === "storage") {
    const key = a.key;
    if (!["gamesDir", "cacheDir"].includes(key)) throw Error("未知目录");
    let dir = defaults[key];
    if (!a.reset) {
      const result = await dialog.showOpenDialog(win, {
        title: key === "gamesDir" ? "游戏安装目录" : "下载缓存目录",
        defaultPath: storage()[key],
        properties: ["openDirectory", "createDirectory"],
      });
      if (result.canceled) return;
      dir = result.filePaths[0];
      if (!/^[a-z]:\\/i.test(dir)) throw Error("请选择本地磁盘");
      fs.accessSync(dir, fs.constants.W_OK);
    }
    const other = storage()[key === "gamesDir" ? "cacheDir" : "gamesDir"];
    if (!path.relative(dir, other)) throw Error("缓存和安装目录不能相同");
    state[key] = a.reset ? undefined : dir;
    write();
    return snapshot();
  }
  if (action === "window") {
    if (a === "min") hideToTray();
    if (a === "max") win.isMaximized() ? win.unmaximize() : win.maximize();
    if (a === "close") win.close();
    return;
  }
  if (action === "launcherCheck" || action === "launcherDownload") {
    if (updating) throw Error("Update in progress");
    if (action === "launcherDownload") {
      if (!candidate || candidate.version !== a.version)
        throw Error("Check again");
      if (assisting || uninstalling.size || [...jobs.keys()].some(busy))
        throw Error("Games busy");
      installingLauncher = true;
    }
    updating = true;
    let restarting = false;
    try {
      const request = await launcherRequest(proxies().launcher);
      if (action === "launcherCheck") {
        candidate = null;
        candidate = await checkLauncher(request, app.getVersion());
        return candidate?.version || "";
      }
      await upgrade(app, candidate, request, (percent) =>
        send("launcherProgress", percent),
      );
      restarting = true;
      setImmediate(() => app.quit());
      return "restarting";
    } finally {
      updating = installingLauncher = restarting;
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
    state.trayOnLaunch = a.trayOnLaunch !== false;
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
    if (a.assist === true) {
      if (
        !helper.target({
          id,
          exe: b.exe || locations[id]?.exe,
          launcher: b.launcher || locations[id]?.launcher,
          source: text(a.source),
        })
      )
        throw Error("请检查国服游戏和官方启动器是否在同一标准安装目录中");
      b.assist = true;
    }
    if (
      b.bg &&
      (!/^[a-z]:\\.+\.(png|jpe?g|webp|webm|mp4)$/i.test(b.bg) || !file(b.bg))
    )
      throw Error("背景路径无效");
    if (old.directRoot && b.exe !== old.exe) jobs.delete(id);
    if (old.directRoot && b.exe === old.exe)
      Object.assign(b, {
        directRoot: old.directRoot,
        local: old.local,
        originalExe: old.originalExe,
      });
    if (["wuwa", "wuwa-global"].includes(id)) delete remote[id];
    if (!a.id || old.custom) {
      if (a.iconPath) {
        b.iconPath = text(a.iconPath);
        if (
          !/^[a-z]:\\.+\.(png|jpe?g|webp|ico)$/i.test(b.iconPath) ||
          !file(b.iconPath)
        )
          throw Error("图标路径无效");
      }
      if (!b.exe && !b.launcher && !a.source)
        throw Error("请选择程序或填写清单");
    }
    if (!old.direct) {
      if (old.packageRoot && old.exe === b.exe && old.source !== text(a.source))
        throw Error("请先卸载原清单管理的游戏，或重新定位后再更换清单");
      if (a.source) b.source = url(a.source);

      if (old.source === b.source && old.exe === b.exe) {
        b.local = old.local;
        b.packageRoot = old.packageRoot;
        b.originalExe = old.originalExe;
      }
      delete remote[id];
      polls.delete(id);
      jobs.delete(id);
    }
    state.items[id] = b;
    state.last = id;
    write();
    return snapshot();
  }
  if (action === "all") {
    for (const { id } of list()) {
      if (!a.ids?.includes(id)) continue;
      const x = game(id);
      if (x.ready && x.update && (x.direct || polls.has(id))) enqueue(id);
    }
    return snapshot();
  }
  const g = game(a.id),
    id = g.id;
  switch (action) {
    case "locate": {
      if (busy(id)) throw Error("请先完成或取消下载");
      const expected =
        (id === "nikki" ? "launcher.exe" : "") ||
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
            ...(key === id
              ? []
              : [b.exe, b.directRoot, b.packageRoot, b.originalExe]),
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
            "请先退出游戏并备份存档。将以下专用目录整体移到回收站，包含全部版本和目录内的存档。保留游戏库条目和原安装。\n\n" +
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
    case "feed":
      if (!state.art || g.custom) return;
      return routed(g.region, (request) => feed(g, state.lang, request));
    case "site":
      return shell.openExternal(url(g.site));
    case "post": {
      const p = new URL(url(a.link));
      if (!postAllowed(g, p.href))
        throw Error("不支持的公告地址");
      return shell.openExternal(p.href);
    }
    case "folder":
      if (!g.ready && !g.official) throw Error("请先定位游戏");
      return shell.showItemInFolder(g.ready ? g.exe : g.launcher);
    case "start": {
      if (assisting) throw Error("游戏正在托管启动，请稍候");
      if (busy(id)) throw Error("请先完成或取消更新");
      const assist = !a.official && g.assist && g.canAssist;
      const plan = !a.official && launch.plan(g);
      const p = a.official
        ? g.launcher
        : assist
          ? helper.target(g)
          : plan?.exe || g.exe;
      assertExe(p);
      if (assist) {
        assisting = id;
        try {
          if (!app.isPackaged) {
            fs.mkdirSync(assistDir, { recursive: true });
            require("./build/updater.cjs").launchAssist(assistDir);
          }
          const result = await helper.start(g, assistExe, (exe) =>
            id === "endfield" ? launch.execute(plan) : shell.openPath(exe),
          );
          if (result !== "started") return { assistStatus: result };
        } finally {
          assisting = undefined;
        }
      } else if (plan) {
        await launch.execute(plan);
        if (plan.official) return true;
      } else if (!a.official && (id === "wuwa" || id === "wuwa-global")) {
        await kuro.launch(p);
      } else {
        const error = await shell.openPath(p);
        if (error) throw Error(error);
      }
      if (a.official) return true;
      const usage = record(state, id, "launch");
      write();
      if (state.trayOnLaunch !== false) hideToTray();
      return usage;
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
    case "download":
      if (!g.direct && !polls.has(id)) throw Error("请先检查更新");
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
          if (j.view.status === "error") {
            const dirs = pathsFor(g, storage(), home);
            if (j.root !== dirs.root || j.cache !== dirs.cache) j.view.done = 0;
            Object.assign(j, dirs);
            j.view.root = dirs.root;
          }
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
    win.on("minimize", hideToTray);
    win.webContents.setWindowOpenHandler(() => ({ action: "deny" }));
    win.webContents.on("will-navigate", (e) => e.preventDefault());
    ipcMain.handle("call", (e, ...args) => {
      if (e.senderFrame !== win.webContents.mainFrame) throw Error("非法来源");
      return handle(...args);
    });
    app.on("second-instance", showLauncher);
    app.once("will-quit", removeTray);
    if (probe) {
      if (
        app.isPackaged &&
        (!file(path.join(process.resourcesPath, "LunaPortUpdater.exe")) ||
          !file(assistExe))
      )
        return app.exit(5);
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
