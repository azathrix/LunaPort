<script setup lang="ts">
import {
  computed,
  ref,
  shallowRef,
  watch,
  nextTick,
  onMounted,
  onUnmounted,
} from "vue";
import { api } from "./native";
import {
  LayoutGrid,
  Download,
  Settings,
  Minus,
  Square,
  X,
  Plus,
  FolderOpen,
  Globe,
  SlidersHorizontal,
  Play,
  RotateCw,
  ChevronRight,
  Search,
  ArrowUpRight,
  Pause,
  FileUp,
  ScanLine,
  Check,
  House,
  Ellipsis,
  ChevronDown,
  LoaderCircle,
} from "@lucide/vue";
type Job = {
  root?: string;
  stage?: string;
  id: string;
  status: string;
  total: number;
  done: number;
  error?: string;
};

type Game = {
  direct?: boolean;
  directRoot?: string;
  region: "cn" | "global" | "local";
  managedInstall?: boolean;
  plays: number;
  lastPlay: number;

  id: string;
  name: string;
  en: string;
  color: string;
  brand: string;
  site?: string;
  custom?: boolean;
  exe?: string;
  launcher?: string;
  source?: string;
  bg?: string;
  picture?: string;
  art?: string;
  icon?: string;
  iconPath?: string;
  visual?: { icon: string; art: string };
  video?: boolean;
  biz?: string;
  ready: boolean;
  official: boolean;
  assist?: boolean;
  canAssist?: boolean;
  launcherOnly?: boolean;
  local?: string;
  remote?: string;
  update?: boolean;
  pre?: string;
  job?: Job;
};
type ProxyKey = "launcher" | "cn" | "global" | "local";
type ProxySettings = Record<
  ProxyKey,
  { mode: "direct" | "system" | "custom"; address: string }
>;
type State = {
  proxies?: ProxySettings;
  gamesDir: string;
  cacheDir: string;
  rows: Game[];
  available: Game[];
  last: string;
  reduced: boolean;
  managed: boolean;
  auto: boolean;
  art: boolean;
  lang: string;
  version: string;
  launcherAuto: boolean;
  trayOnLaunch: boolean;
  startupCheck?: boolean;
  scanTest?: boolean;
  errors?: string[];
};
import { resolveArt, resetArt } from "./art";
import navigatorCover from "../site/navigator.jpg";
const wallpaper = ref<HTMLVideoElement>();
function syncVideo() {
  const video = wallpaper.value;
  if (!video) return;
  if (
    tab.value !== 0 ||
    document.hidden ||
    data.value.reduced ||
    matchMedia("(prefers-reduced-motion: reduce)").matches
  )
    video.pause();
  else
    void video.play().catch((e) => {
      if (e.name !== "AbortError") notify(e.message);
    });
}
const catalogLoading = ref(false);
const libraryLoading = ref(false);
const catalog = shallowRef<Game[]>([]);
let generation = 0;
let pendingRows: Game[] | undefined;
const incomplete = ref<Game[]>([]);
const missingArt = ref(0);
let catalogCount = 0;
const startupError = ref("");
const data = ref<State>({
  gamesDir: "",
  cacheDir: "",
  rows: [],
  available: [],
  reduced: false,
  managed: false,
  auto: true,
  art: true,
  lang: "zh",
  last: "",
  version: "",
  launcherAuto: true,
  trayOnLaunch: true,
});
const tab = ref(0),
  selected = ref(""),
  query = ref(""),
  msg = ref(""),
  checking = ref(false);
const picking = ref(false),
  search = ref(""),
  loaded = ref(false);
const server = ref("all"),
  pickServer = ref("cn"),
  expanded = ref(false),
  launching = ref(""),
  scanning = ref(false);
const regionName = (x: Partial<Game>) =>
  x.region === "global"
    ? x.id === "hi3-global"
      ? t("欧美服", "Global (NA/EU)")
      : t("外服", "Global")
    : x.region === "cn"
      ? t("国服", "CN")
      : t("本地", "Local");
const sorted = computed(() =>
  [...data.value.rows].sort(
    (a, b) => b.plays - a.plays || b.lastPlay - a.lastPlay,
  ),
);
const paired = (x: Game) =>
  !x.custom &&
  data.value.rows.find(
    (row) =>
      row.id === (x.region === "cn" ? x.id + "-global" : x.id.slice(0, -7)),
  );
const regions = computed(() => [
  { id: "all", label: t("全部", "All") },
  { id: "cn", label: t("国服", "CN") },
  { id: "global", label: t("外服", "Global") },
  ...(data.value.rows.some((x) => x.custom)
    ? [{ id: "local", label: t("本地", "Local") }]
    : []),
]);
const railBox = ref<HTMLDivElement>();
const rail = computed(() => {
  const rows = sorted.value;
  if (expanded.value || rows.length <= 5) return rows;
  const top = rows.slice(0, 5);
  if (g.value && !top.includes(g.value)) top[4] = g.value;
  return top;
});
function switchRegion(x: Game) {
  const other = paired(x);
  if (other) void choose(other);
}
function onMediaError(event: Event) {
  const target = event.target as HTMLMediaElement | HTMLImageElement;
  if (g.value && target.getAttribute("src") === art.value) hide(g.value);
}
const browsing = computed(
  () => tab.value === 1 && !libraryLoading.value && !data.value.rows.length,
);
const catalogRegion = computed(() => {
  if (picking.value) return pickServer.value;
  if (browsing.value) return server.value === "global" ? "global" : "cn";
  return "";
});
const choices = computed(() =>
  data.value.available.filter(
    (x) =>
      x.region === catalogRegion.value &&
      (x.name + x.brand + x.en)
        .toLowerCase()
        .includes(
          (picking.value ? search.value : query.value).trim().toLowerCase(),
        ),
  ),
);
function hide(x: Game) {
  resetArt();
  data.value.rows = data.value.rows.filter((row) => row.id !== x.id);
  data.value.available = data.value.available.filter((row) => row.id !== x.id);
  if (x.custom && !incomplete.value.some((i) => i.id === x.id))
    incomplete.value.push(x);
}
function openPicker() {
  pickServer.value = server.value === "global" ? "global" : "cn";
  search.value = "";
  picking.value = true;
}
const adding = ref(false);
async function add(id: string, install = false) {
  if (adding.value) return;
  adding.value = true;
  try {
    const r = await refresh("add", { id });
    if (!r) return;
    picking.value = false;
    selected.value = id;
    const game = data.value.rows.find((x) => x.id === id);
    if (!game) {
      notify(
        t("已添加，游戏素材暂时无法加载", "Added. Artwork is unavailable."),
      );
      return;
    }
    if (server.value !== "all") server.value = game.region;
    tab.value = 0;
    query.value = "";
    if (install && game.direct && !game.ready) await downloadGame(game);
    if (data.value.auto) void check(true);
  } finally {
    adding.value = false;
  }
}
async function scanGames() {
  if (scanning.value) return;
  scanning.value = true;
  const ids = new Set(data.value.rows.map((x) => x.id));
  const r = await refresh("scan");
  scanning.value = false;
  if (!r) return;
  const added = data.value.rows.filter((x) => !ids.has(x.id));
  const count = data.value.rows.filter((x) => !x.custom && x.ready).length;
  notify(
    added.length
      ? t("已添加 ", "Added ") + added.map((x) => x.name).join("、")
      : missingArt.value
        ? t(
            `已识别 ${missingArt.value} 款游戏，图标或封面未加载，请检查在线素材和代理设置`,
            `Artwork unavailable for ${missingArt.value} games. Check artwork and proxy settings.`,
          )
        : count
          ? t(
              `已识别 ${count} 款已安装游戏，均在游戏库中`,
              `${count} installed games already in your library`,
            )
          : t("没有发现新游戏", "No new games found"),
  );
  if (added.length && data.value.auto) void check(true);
}
const draft = ref<Partial<Game> | null>(null);
const g = computed(
  () =>
    data.value.rows.find((x) => x.id === selected.value) || data.value.rows[0],
);
watch(
  [expanded, selected, tab, () => rail.value.map((x) => x.id).join(",")],
  () => {
    const box = railBox.value;
    if (!box) return;
    if (!expanded.value) box.scrollTop = 0;
    else
      box
        .querySelector(".selected")
        ?.scrollIntoView({ block: "nearest", behavior: "instant" });
  },
  { flush: "post" },
);
const art = computed(() => (g.value ? g.value.picture : navigatorCover));
const t = (zh: string, en: string) => (data.value.lang === "en" ? en : zh);
type Feed = {
  posts: { title: string; date: string; link: string }[];
  onlineIcon?: string;
  art?: string;
};
const feeds = new Map<string, Feed>();
const news = ref<Feed["posts"]>([]);
let feedTimer: number;
const feedKey = (id: string, lang: string) => id + ":" + lang;
function withFeed(x: Game, lang: string) {
  const feed = feeds.get(feedKey(x.id, lang));
  return feed
    ? { ...x, onlineIcon: feed.onlineIcon, art: x.art || feed.art }
    : x;
}
const visible = computed(() =>
  sorted.value.filter(
    (x) =>
      (server.value === "all" || x.region === server.value) &&
      (x.name + x.en + x.brand)
        .toLowerCase()
        .includes(query.value.toLowerCase()),
  ),
);
const updates = computed(() =>
  data.value.rows.filter((x) => x.ready && x.update),
);
const tabs = computed(() => [
  t("主页", "Home"),
  t("游戏库", "Library"),
  t("更新中心", "Updates"),
]);
const bytes = (n: number) =>
  n >= 1024 ** 3
    ? (n / 1024 ** 3).toFixed(2) + " GiB"
    : n >= 1048576
      ? (n / 1048576).toFixed(1) + " MiB"
      : Math.round(n / 1024) + " KiB";
let timer: number;
function notify(s: string) {
  msg.value = s;
  clearTimeout(timer);
  timer = window.setTimeout(() => (msg.value = ""), 4800);
}
async function call(action: string, arg: any = { id: g.value?.id }) {
  try {
    return await api.call(action, JSON.parse(JSON.stringify(arg)));
  } catch (e) {
    if (action === "load" && !loaded.value) startupError.value = String(e);
    notify(String(e).split("Error: ").pop() || String(e));
  }
}
// Preserve the original tie-break order without waiting for slower images.
function insertReady(list: Game[], row: Game, order: Map<string, number>) {
  const index = list.findIndex((x) => order.get(x.id)! > order.get(row.id)!);
  list.splice(index < 0 ? list.length : index, 0, row);
}
// Only verify artwork for the visible picker region. Late responses must not
// restore entries removed by a scan, a selection or a change of region.
watch([catalogRegion, catalog], async ([region, rows], _, cleanup) => {
  if (!region) return;
  data.value.available = [];
  let active = true;
  cleanup(() => (active = false));
  catalogLoading.value = true;
  const { lang, art: online } = data.value;
  const candidates = rows.filter((x) => x.region === region);
  const order = new Map(candidates.map((x, i) => [x.id, i]));
  await Promise.all(
    candidates.map(async (x) => {
      const pair = await resolveArt(withFeed(x, lang), online);
      if (!active || !pair) return;
      insertReady(data.value.available, { ...x, ...pair }, order);
    }),
  );
  if (active) catalogLoading.value = false;
});

async function refresh(action = "load", arg?: any) {
  const result = await call(action, arg);
  if (result) {
    if (action === "scan") resetArt();
    catalogCount =
      result.rows.filter((x: Game) => !x.custom).length +
      result.available.length;
    const current = ++generation;
    const all: Game[] = result.rows;
    pendingRows = all;
    const waiting: Game[] = result.available;
    result.available = [];
    const initial = !loaded.value;
    const order = initial ? new Map(all.map((x, i) => [x.id, i])) : null;
    if (initial) {
      data.value = { ...result, rows: [] };
      catalog.value = waiting;
      selected.value = result.last;
      networkDraft.value = JSON.parse(JSON.stringify(result.proxies));
      document.title = "LunaPort v" + result.version;
      libraryLoading.value = !!all.length;
      loaded.value = true;
      if (result.launcherAuto && result.startupCheck) void launcherUpdate();
    }
    const complete = new Set<Game>();
    await Promise.all(
      all.map(async (x) => {
        const pair = await resolveArt(withFeed(x, result.lang), result.art);
        if (pair && current === generation) {
          Object.assign(x, pair);
          complete.add(x);
          if (order) insertReady(data.value.rows, x, order);
        }
      }),
    );
    if (current !== generation) return;
    libraryLoading.value = false;
    incomplete.value = all.filter((x: Game) => x.custom && !complete.has(x));
    missingArt.value = all.filter(
      (x: Game) => !x.custom && !complete.has(x),
    ).length;
    if (initial) {
      result.rows = data.value.rows;
    } else {
      result.rows = all.filter((x) => complete.has(x));
      data.value = result;
      catalog.value = waiting;
    }
    pendingRows = undefined;
    if (
      server.value === "local" &&
      !result.rows.some((row: Game) => row.custom)
    )
      server.value = "all";
    if (result.rows.length <= 5) expanded.value = false;
  }
  return result;
}
async function check(silent = false) {
  if (checking.value) return;
  if (!silent) void refreshFeed();
  checking.value = true;
  const r = await refresh("check", { ids: data.value.rows.map((x) => x.id) });
  checking.value = false;
  if (r?.errors?.length) notify(r.errors.join(" · "));
  else if (r && !silent)
    notify(
      t("检查完成，可更新 ", "Available updates: ") + updates.value.length,
    );
}
async function choose(x: Game) {
  selected.value = x.id;
  if (server.value !== "all") server.value = x.region;
  tab.value = 0;
  query.value = "";
  await call("select", { id: x.id });
}
function edit(x?: Game) {
  picking.value = false;
  draft.value = x ? { ...x } : { name: "" };
}
async function save() {
  const r = await refresh("save", draft.value);
  if (r) {
    draft.value = null;
    selected.value = r.last;
    tab.value = 0;
    if (incomplete.value.some((x) => x.id === r.last)) {
      tab.value = 3;
      notify(
        t(
          "已保存，请补齐有效图标和背景后显示",
          "Saved. Add a valid icon and background to show this game.",
        ),
      );
    } else if (g.value?.source) void check(true);
  }
}
async function locate(x: Game) {
  const result = await refresh("locate", { id: x.id });
  if (result) {
    selected.value = x.id;
    notify(t("已定位 ", "Linked ") + x.name + " · " + regionName(x));
    if (data.value.auto) void check(true);
  }
}
async function uninstall() {
  const x = draft.value;
  if (!x?.id) return;
  const result = await call("uninstall", { id: x.id });
  if (!result) return;
  if (result !== "system") {
    draft.value = null;
    await refresh();
    notify(t("已卸载月港管理的版本", "Managed installation removed"));
  } else {
    draft.value = null;
    notify(
      t(
        "请在系统中选择对应游戏卸载，完成后重新扫描",
        "Uninstall in Windows, then scan again",
      ),
    );
  }
}
async function remove() {
  if (
    !confirm(
      t("仅移出游戏库，保留游戏文件？", "Remove from library and keep files?"),
    )
  )
    return;
  if (await refresh("remove", { id: draft.value?.id })) {
    draft.value = null;
    selected.value = data.value.last;
  }
}
async function pick(field: "exe" | "launcher" | "bg" | "iconPath") {
  const p = await call("pick", field);
  if (p && draft.value) {
    draft.value[field] = p;
    if (!draft.value.name)
      draft.value.name = p
        .split("\\")
        .pop()
        .replace(/\.exe$/i, "");
  }
}
function drop(file: string) {
  picking.value = false;
  const name = file.split(/[\\/]/).pop() || "";
  if (/\.exe$/i.test(name))
    draft.value = { exe: file, name: name.slice(0, -4) };
  else notify(t("请拖入 EXE 文件", "Drop an EXE file"));
}
function assisted(x: Game) {
  return x.canAssist && x.assist;
}
function status(x: Game) {
  if (assisted(x)) return t("官方启动器托管", "Assisted launch");
  if (x.id === "silver" && x.local && !x.source)
    return t("本地版本 ", "Local version ") + x.local;
  if (x.launcherOnly) return t("通过官方启动器启动", "Official launcher");
  if (!x.ready && (x.direct || x.source)) return t("未安装", "Not installed");

  if (x.update) return t("可更新至 ", "Update to ") + x.remote;
  if (x.local && x.remote === x.local)
    return t("已是最新 ", "Up to date ") + x.local;
  if (x.local) return t("本地版本 ", "Local version ") + x.local;
  if (x.source) return t("已安装", "Installed");
  if (x.ready) return t("已定位游戏", "Detected");
  return t(
    "暂不支持月港安装，可定位已有游戏",
    "Local game or manifest required",
  );
}
function activeJob(x: Game) {
  return !!x.job && ["running", "paused", "queued"].includes(x.job.status);
}
function installLabel(x: Game) {
  return !x.ready
    ? t("安装", "Install")
    : x.update
      ? t("更新", "Update")
      : t("校验修复", "Repair");
}
async function downloadGame(x: Game) {
  if (activeJob(x)) {
    tab.value = 2;
    return;
  }
  if (x.source && !x.remote) {
    if (checking.value) {
      notify(
        t("正在检查版本，请稍后再试", "Checking version, try again shortly"),
      );
      return;
    }
    await check(true);
    if (!data.value.rows.find((row) => row.id === x.id)?.remote) return;
  }
  await refresh("download", { id: x.id });
}
function label(x: Game) {
  if (x.id === "silver" && !x.source && x.ready && !x.launcherOnly)
    return t("定位官方启动器", "Locate launcher");
  if ((x.direct || x.source) && (!x.ready || x.update)) return installLabel(x);
  if (x.launcherOnly) return t("打开启动器", "Open launcher");
  if (x.ready || assisted(x)) return t("开始游戏", "Play");
  return t("定位游戏", "Locate game");
}
async function start(x: Game, official: boolean) {
  if (launching.value) return;
  launching.value = x.id;
  try {
    const result = await call("start", { id: x.id, official });
    if (result) {
      if (result.assistStatus) {
        const hints: Record<string, string> = {
          running: t("游戏已在运行", "Game is already running"),
          cancelled: t(
            "已取消托管，请在官方启动器中继续",
            "Cancelled. Continue in the official launcher.",
          ),
          timeout: t(
            "未检测到游戏启动，请查看官方启动器",
            "Game not detected. Check the official launcher.",
          ),
          manual: t(
            "请在官方启动器中继续登录、更新或启动",
            "Continue login, update or launch in the official launcher.",
          ),
        };
        notify(hints[result.assistStatus] || hints.manual);
        return;
      }
      const row = data.value.rows.find((r) => r.id === x.id);
      if (row && typeof result === "object") Object.assign(row, result);
      notify(
        t("已请求启动 ", "Launch requested: ") + x.name + " · " + regionName(x),
      );
      await new Promise((r) => window.setTimeout(r, 1600));
    }
  } finally {
    launching.value = "";
  }
}
async function run(x: Game) {
  if (x.id === "silver" && !x.source && x.ready && !x.launcherOnly) {
    edit(x);
    await pick("launcher");
    return;
  }
  if (activeJob(x)) {
    tab.value = 2;
    return;
  }
  if ((x.direct || x.source) && (!x.ready || x.update)) return downloadGame(x);
  if (x.ready || assisted(x) || x.launcherOnly) return start(x, false);
  return locate(x);
}
async function prefs() {
  await refresh("prefs", {
    reduced: data.value.reduced,
    managed: data.value.managed,
    auto: data.value.auto,
    launcherAuto: data.value.launcherAuto,
    trayOnLaunch: data.value.trayOnLaunch,
    lang: data.value.lang,
    art: data.value.art,
  });
}
const jobName = (s: string) =>
  (
    ({
      queued: t("排队中", "Queued"),
      running: t("下载并校验", "Downloading"),
      paused: t("已暂停", "Paused"),
      error: t("失败", "Failed"),
      done: t("已完成", "Done"),
      cancelled: t("已取消", "Cancelled"),
    }) as Record<string, string>
  )[s];
const homeJob = computed(() => {
  const game = g.value;
  const job = game?.job;
  if (!job || (!activeJob(game) && job.status !== "error")) return;
  const manifest = job.stage === "manifest";
  const known =
    !manifest && job.total > 0 && (!game.direct || job.stage === "install");
  const percent = known
    ? Math.min(100, Math.max(0, Math.floor((job.done * 1000) / job.total) / 10))
    : undefined;
  let text = jobName(job.status);
  if (job.status === "error") text = t("任务失败", "Task failed");
  else if (job.status === "running") {
    if (!known) text = t("读取清单", "Fetching manifest");
    else if (percent === 100) text = t("正在完成", "Finishing");
    else if (!game.ready) text = t("安装中", "Installing");
    else if (game.update) text = t("更新中", "Updating");
    else text = t("校验修复中", "Repairing");
  }
  return {
    text,
    status: job.status,
    percent,
    detail:
      job.status === "error"
        ? t("查看原因或重试", "View error or retry")
        : known
          ? bytes(job.done) + " / " + bytes(job.total)
          : t("查看更新中心", "View updates"),
  };
});
// 公告和封面独立于版本检查。切换游戏后迟到的请求不能覆盖当前页面。
let feedGeneration = 0;
async function refreshFeed() {
  const current = ++feedGeneration;
  const x = g.value;
  const { lang, art: online } = data.value;
  if (
    !x ||
    !online ||
    !(x.biz || x.id === "wuwa" || x.id === "wuwa-global" || x.id === "silver")
  ) {
    news.value = [];
    return;
  }
  const key = feedKey(x.id, lang);
  news.value = feeds.get(key)?.posts || [];
  try {
    const feed: Feed | undefined = await api.call("feed", { id: x.id });
    if (!feed || current !== feedGeneration) return;
    feeds.set(key, feed);
    news.value = feed.posts;
    if (x.id === "silver") return;
    const row = g.value;
    if (!row || row.id !== x.id) return;
    const pair = await resolveArt(
      {
        ...withFeed(row, lang),
        picture:
          row.picture?.startsWith("http://asset.localhost/") && row.bg
            ? row.picture
            : undefined,
      },
      true,
    );
    if (pair && current === feedGeneration && row === g.value)
      Object.assign(row, pair);
  } catch (error) {
    console.warn("官网内容暂不可用", x.id, String(error));
  }
}
function refreshVisibleFeed() {
  if (!document.hidden) void refreshFeed();
}
watch(
  () => [g.value?.id, data.value.art, data.value.lang].join(":"),
  refreshFeed,
);
watch([tab, wallpaper, () => data.value.reduced], syncVideo, { flush: "post" });
const networkDraft = ref<ProxySettings>();
const proxyScopes = computed(
  () =>
    [
      { key: "launcher", name: t("月港更新 · GitHub", "LunaPort · GitHub") },
      { key: "cn", name: t("国服游戏", "CN games") },
      { key: "global", name: t("外服游戏", "Global games") },
      { key: "local", name: t("自定义游戏", "Custom games") },
    ] as const,
);
const savingNetwork = ref(false);
async function saveNetwork() {
  if (savingNetwork.value) return;
  savingNetwork.value = true;
  try {
    const result = await call("proxies", networkDraft.value);
    if (!result) return;
    data.value.proxies = result;
    resetArt();
    await refresh();
    networkDraft.value = JSON.parse(JSON.stringify(result));
    notify(
      t(
        "网络设置已保存，新请求和重试将使用新设置",
        "Saved for new requests and retries",
      ),
    );
    updateStatus.value = "";
  } finally {
    savingNetwork.value = false;
  }
}
function launcherError(error: unknown) {
  const detail = String(error).split("Error: ").pop() || "";
  if (detail.includes("Games busy"))
    return t(
      "请先完成或取消游戏任务，再更新月港",
      "Finish or cancel game tasks before updating LunaPort.",
    );
  if (detail.includes("Restart unavailable"))
    return t(
      "无法启动更新程序，旧版已保留。请检查更新程序是否被阻止。",
      "Updater unavailable. Check whether the updater was blocked.",
    );
  if (detail.includes("EEXIST"))
    return t(
      "下载目录已有同名文件，请移走后重试",
      "Move the existing file in Downloads and retry.",
    );
  if (detail.includes("ENOSPC"))
    return t("磁盘空间不足", "Not enough disk space.");
  if (/EACCES|EPERM|EROFS|EBUSY/.test(detail))
    return t(
      "无法写入更新文件，请检查启动器目录权限或文件占用",
      "Cannot write the update. Check folder permissions and file locks.",
    );
  if (
    /Invalid download range|Download interrupted|ERR_CONNECTION_CLOSED|ERR_CONNECTION_RESET/.test(
      detail,
    )
  )
    return t(
      "附件下载中断，请重试或检查月港更新代理",
      "Download interrupted. Retry or check your launcher proxy.",
    );
  const limit = detail.match(/GitHub rate limit(?: (\d+))?/);
  if (limit) {
    const reset = Number(limit[1]);
    return (
      t(
        "GitHub 请求已限流，请稍后重试或更换网络",
        "GitHub rate limit. Retry later or change network.",
      ) +
      (reset > 0
        ? " · " +
          t("预计恢复 ", "Reset ") +
          new Date(reset * 1000).toLocaleTimeString()
        : "")
    );
  }
  if (/timeout|timed out|TIMED_OUT/i.test(detail))
    return t(
      "连接超时，请检查网络与代理",
      "Connection timed out. Check proxy settings.",
    );
  if (/Invalid GitHub asset|SHA-256|Size mismatch/.test(detail))
    return t(
      "版本文件或校验值异常，已停止更新",
      "Invalid asset or checksum. Update stopped.",
    );
  const reason = detail.match(
    /GitHub HTTP \d+|ERR_[A-Z_]+|ENOSPC|EACCES|EPERM/,
  )?.[0];
  return (
    t("请检查网络和月港更新代理", "Check your network and launcher proxy") +
    (reason ? " · " + reason : "")
  );
}
const newer = ref(""),
  updateStatus = ref(""),
  updateBusy = ref(false),
  downloadPercent = ref<number | null>(null),
  restarting = ref(false);
const updateLabel = computed(() => {
  if (restarting.value) return t("重启中", "Restarting");
  if (downloadPercent.value === 100) return t("校验中", "Verifying");
  if (downloadPercent.value !== null) return downloadPercent.value + "%";
  return t("立即更新", "Update now");
});
let offLauncher: (() => void) | undefined;
let offProgress: (() => void) | undefined;
async function launcherUpdate(download = false) {
  if (updateBusy.value) return;
  updateBusy.value = true;
  updateStatus.value = download
    ? t("正在下载…", "Downloading…")
    : t("正在检查…", "Checking…");
  try {
    if (download) {
      downloadPercent.value = 0;
      await api.call("launcherDownload", {
        version: newer.value,
      });
      restarting.value = true;
      updateStatus.value = t(
        "已校验，正在重启月港…",
        "Verified. Restarting LunaPort…",
      );
    } else {
      newer.value = await api.call("launcherCheck");
      updateStatus.value = newer.value
        ? t("发现新版本", "Update available")
        : t("暂无新版本", "No updates available");
    }
  } catch (error) {
    if (!download) newer.value = "";
    updateStatus.value = launcherError(error);
    if (download) notify(updateStatus.value);
  } finally {
    if (!restarting.value) {
      downloadPercent.value = null;
      updateBusy.value = false;
    }
  }
}
const offDrop = api.drop(drop);
onUnmounted(() => {
  offDrop();
  ++feedGeneration;
  clearInterval(feedTimer);
  document.removeEventListener("visibilitychange", refreshVisibleFeed);
  offLauncher?.();
  offProgress?.();
  clearTimeout(timer);
  document.removeEventListener("visibilitychange", syncVideo);
});
onMounted(async () => {
  document.addEventListener("visibilitychange", refreshVisibleFeed);
  feedTimer = window.setInterval(refreshVisibleFeed, 15 * 60 * 1000);
  document.addEventListener("visibilitychange", syncVideo);
  offProgress = api.progress((j: Job) => {
    const x = data.value.rows.find((x) => x.id === j.id);
    if (x) x.job = j;
    // 素材校验期间也同步新快照，避免切换页面后进度倒退。
    const pending = pendingRows?.find((row) => row.id === j.id);
    if (pending) pending.job = j;
    if (j.status === "done") void refresh();
  });
  offLauncher = api.launcherProgress((p: number) => {
    if (downloadPercent.value === null) return;
    downloadPercent.value = p;
    updateStatus.value =
      p === 100
        ? t("正在校验新版…", "Verifying update…")
        : t("正在下载 ", "Downloading ") + p + "%";
  });
  await loadLibrary();
});
async function loadLibrary() {
  startupError.value = "";
  if (!(await refresh())) return;
  await nextTick();
  if (data.value.startupCheck === false) {
    if (data.value.scanTest) {
      const expected = data.value.rows.length;
      const scanned = await refresh("scan");
      await nextTick();
      await api.scanTest(
        catalogCount,
        data.value.version,
        scanned ? expected : 0,
      );
      return;
    }
    await api.selfTest(catalogCount, data.value.version, data.value.art, () =>
      refresh("remove", { id: "local-test" }),
    );
    return;
  }
  if (data.value.auto) void check(true);
}
</script>
<template>
  <div v-if="startupError" class="boot failure">
    <strong>无法载入游戏库</strong>
    <small>{{ startupError }}</small>
    <div>
      <button @click="loadLibrary">重试</button>
      <button @click="call('window', 'close')">退出</button>
    </div>
  </div>
  <div v-else-if="!loaded" class="boot">
    <img class="portrait" src="/avatar.png" /><img
      class="wordmark"
      src="/logo.png"
      alt="LunaPort"
    />
  </div>
  <main
    v-if="loaded"
    :class="{ reduced: data.reduced }"
    :style="{ '--accent': g?.color || '#ffe0a1' }"
    @keydown.esc="
      draft = null;
      picking = false;
    "
  >
    <Transition name="scene"
      ><video
        v-if="g?.video"
        :key="art"
        class="wall"
        :src="art"
        @error="onMediaError"
        ref="wallpaper"
        loop
        muted
      ></video>
      <img
        v-else
        class="wall"
        :class="{ welcome: !g }"
        :src="art"
        :key="art"
        @error="onMediaError"
      />
    </Transition>
    <div class="shade" :class="{ solid: tab }"></div>
    <header data-tauri-drag-region>
      <strong data-tauri-drag-region
        ><img data-tauri-drag-region class="portrait" src="/avatar.png" /><img
          data-tauri-drag-region
          class="wordmark"
          src="/logo.png"
          alt="LunaPort"
        /><small
          class="app-version"
          :title="t('月港启动器版本', 'LunaPort version')"
          >v{{ data.version }}</small
        ></strong
      >
      <nav>
        <button
          v-for="(name, i) in tabs"
          :class="{ active: tab === i }"
          @click="tab = i"
        >
          <component :is="[House, LayoutGrid, Download][i]" />{{ name
          }}<b v-if="i === 2 && updates.length">{{ updates.length }}</b>
        </button>
      </nav>
      <button
        v-if="newer"
        class="update-now"
        :disabled="updateBusy"
        :title="
          t('更新并重启月港至 v', 'Update and restart LunaPort to v') + newer
        "
        @click="launcherUpdate(true)"
      >
        <LoaderCircle v-if="downloadPercent !== null" class="spin" />
        <Download v-else />
        {{ updateLabel }}
      </button>
      <button
        class="project-link"
        title="GitHub"
        aria-label="GitHub"
        @click="call('project', 'github')"
      >
        <img src="/github.svg" alt="" />
      </button>
      <button
        class="project-link"
        :title="t('月港官网', 'LunaPort website')"
        :aria-label="t('月港官网', 'LunaPort website')"
        @click="call('project', 'website')"
      >
        <Globe />
      </button>
      <button
        class="settings-button"
        :title="t('设置', 'Settings')"
        @click="tab = 3"
      >
        <Settings /></button
      ><i /> <button @click="call('window', 'min')"><Minus /></button
      ><button @click="call('window', 'max')"><Square :size="14" /></button
      ><button class="close" @click="call('window', 'close')"><X /></button>
    </header>
    <aside>
      <div class="rail" ref="railBox">
        <button
          v-for="x in rail"
          :data-rail="x.id"
          :key="x.id"
          :title="x.name + ' · ' + regionName(x)"
          :class="{ selected: x.id === g?.id && !tab }"
          @click="choose(x)"
          :style="{ '--tile': x.color }"
        >
          <img :src="x.icon" :alt="x.name" @error="hide(x)" /><small
            v-if="x.region === 'global'"
            class="os"
            >{{ t("外", "GL") }}</small
          ><em v-if="x.update" />
        </button>
      </div>
      <button
        v-if="data.rows.length > 5"
        class="more"
        @click="expanded = !expanded"
        :aria-expanded="expanded"
        :title="
          expanded
            ? t('只看快捷游戏', 'Shortcuts')
            : t('展开全部游戏', 'Show all')
        "
      >
        <ChevronDown />
      </button>
      <button
        class="add"
        @click="openPicker"
        :title="t('添加游戏', 'Add game')"
      >
        <Plus />
      </button>
    </aside>
    <section v-if="!g && tab === 0" class="hero">
      <div class="title">
        <small>✦　LUNAPORT</small>
        <h1>{{ t("我的游戏", "My games") }}</h1>
        <p v-if="libraryLoading" role="status">
          {{ t("正在加载游戏…", "Loading games…") }}
        </p>
        <p v-else-if="missingArt" role="status">
          {{
            t(
              `已识别 ${missingArt} 款游戏，图标或封面暂不可用。`,
              `Artwork unavailable for ${missingArt} detected games.`,
            )
          }}
          <button @click="tab = 3">
            {{
              t("检查在线素材和代理设置", "Check artwork and proxy settings")
            }}
          </button>
        </p>
        <p v-else>
          {{
            t(
              "扫描已安装的游戏，或从目录中挑选想玩的游戏。",
              "Scan your PC or choose a game to add.",
            )
          }}
        </p>
        <div v-if="!libraryLoading" class="row">
          <button class="primary" @click="scanGames">
            <ScanLine />{{ t("扫描本机", "Scan PC") }}</button
          ><button @click="openPicker">
            <Plus />{{ t("添加游戏", "Add game") }}
          </button>
        </div>
      </div>
    </section>
    <section v-else-if="!tab && g" class="hero" :key="g.id">
      <div
        v-show="
          (!g.art && !art?.includes('launcher-webstatic.mihoyo.com')) || !!g.bg
        "
        class="title"
      >
        <small>✦　{{ g.en }}</small>
        <h1>{{ g.name }}</h1>
      </div>
      <article>
        <div class="row">
          <strong>{{
            news.length ? g.name + t(" · 公告", " · News") : g.name
          }}</strong><span class="fill"></span
          ><button v-if="g.site" @click="call('site')">
            {{ t("官网", "Website") }} <ArrowUpRight />
          </button>
        </div>
        <template v-if="news.length"
          ><button
            class="post"
            v-for="n in news.slice(0, 3)"
            @click="call('post', { id: g.id, link: n.link })"
          >
            <span>{{ n.title }}</span><time>{{ n.date }}</time>
          </button></template
        >
        <template v-else
          ><p v-if="g.ready || assisted(g)">{{ status(g) }}</p>
          <button class="post" @click="edit(g)">
            {{ t("管理游戏", "Manage game") }}<ChevronRight /></button
        ></template>
      </article>
      <footer>
        <div class="row actions">
          <button
            v-if="paired(g)"
            class="region swap"
            :class="g.region"
            @click="switchRegion(g)"
            :title="t('切换已添加的区服', 'Switch edition')"
          >
            {{ regionName(g) }} ⇄
          </button>
          <span v-else class="region" :class="g.region">{{
            regionName(g)
          }}</span>
          <button
            class="locate"
            v-if="!g.ready && (g.direct || g.source)"
            :disabled="activeJob(g)"
            @click="locate(g)"
          >
            <FolderOpen />{{ t("定位游戏", "Locate game") }}
          </button>
          <button
            v-if="g.ready"
            @click="call('folder')"
            :title="t('打开目录', 'Folder')"
          >
            <FolderOpen /></button
          ><button
            v-if="g.official && !g.launcherOnly"
            @click="start(g, true)"
            :disabled="!!launching"
          >
            {{ t("官方启动器", "Launcher") }}<ArrowUpRight /></button
          ><button @click="edit(g)" :title="t('游戏设置', 'Configure')">
            <SlidersHorizontal />
          </button>
        </div>
        <button
          v-if="homeJob"
          class="launch task"
          :title="t('打开更新中心', 'Open updates')"
          @click="tab = 2"
        >
          <Pause v-if="homeJob.status === 'paused'" />
          <ChevronRight v-else-if="homeJob.status === 'error'" />
          <LoaderCircle
            v-else-if="
              homeJob.status === 'running' && homeJob.percent === undefined
            "
            class="spin"
          />
          <Download v-else />
          {{ homeJob.text }}
          <template v-if="homeJob.percent !== undefined">
            <span>{{ homeJob.percent }}%</span>
            <span class="task-track" aria-hidden="true">
              <span
                :style="{ transform: 'scaleX(' + homeJob.percent / 100 + ')' }"
              ></span>
            </span>
          </template>
        </button>
        <button v-else class="launch" :disabled="!!launching" @click="run(g)">
          <LoaderCircle v-if="launching === g.id" class="spin" /><FolderOpen
            v-else-if="!g.ready && !assisted(g) && !g.direct && !g.source"
          /><Download v-else-if="(!g.ready && !assisted(g)) || g.update" /><Play
            v-else
            fill="currentColor"
          />{{ launching === g.id ? t("正在启动", "Launching") : label(g) }}
        </button>
        <small v-if="homeJob">{{ homeJob.detail }}</small>
        <small v-else-if="g.id === 'silver' && g.local && !g.source">{{
          status(g)
        }}</small>
        <small v-else-if="g.launcherOnly && g.canAssist">{{
          t(
            "可在游戏设置中开启托管启动",
            "Enable assisted launch in game settings",
          )
        }}</small>
        <small v-else-if="assisted(g)">{{
          t("托管启动 · 实验性", "Assisted launch · Beta")
        }}</small>
        <small v-else :title="!g.ready ? data.gamesDir : undefined">{{
          !g.ready && !g.direct && !g.source
            ? t("暂未适配月港安装", "Local installation required")
            : !g.ready && (g.direct || g.source)
              ? data.gamesDir
              : g.pre
                ? t("可预下载 ", "Preload ") + g.pre
                : g.remote
                  ? t("游戏版本 ", "Game version ") + g.remote
                  : g.source
                    ? "SHA-256"
                    : g.brand
        }}</small>
      </footer>
    </section>
    <section v-else class="panel" :key="tab">
      <div class="row bar">
        <h2>{{ tabs[tab] || t("设置", "Settings") }}</h2>
        <span class="fill"></span>
        <template v-if="tab === 1"
          ><label class="find"
            ><Search /><input
              v-model="query"
              :placeholder="t('搜索游戏或厂商', 'Search')"
          /></label>
          <button @click="scanGames" :disabled="scanning">
            <ScanLine :class="{ spin: scanning }" />{{
              t("扫描", "Scan")
            }}</button
          ><button class="primary" @click="openPicker">
            <Plus />{{ t("添加游戏", "Add game") }}
          </button></template
        >
        <template v-if="tab === 2"
          ><button :disabled="checking" @click="check()">
            <RotateCw :class="{ spin: checking }" />{{
              t("检查更新", "Check")
            }}</button
          ><button
            class="primary"
            :disabled="
              !updates.some(
                (x) => x.ready && (x.direct || x.source) && !activeJob(x),
              )
            "
            @click="refresh('all', { ids: data.rows.map((x) => x.id) })"
          >
            <Download />{{ t("全部更新", "Update all") }}
          </button></template
        >
      </div>
      <div v-if="browsing" class="row filters">
        <button
          v-for="region in ['cn', 'global']"
          :key="region"
          :data-region="region"
          :class="{ current: catalogRegion === region }"
          :aria-pressed="catalogRegion === region"
          @click="server = region"
        >
          {{ region === "cn" ? t("国服", "CN") : t("外服", "Global") }}
        </button>
        <span class="fill"></span>
        <button @click="edit()">
          <FolderOpen />{{ t("自定义游戏", "Custom game") }}
        </button>
      </div>
      <div v-else-if="tab === 1" class="row filters">
        <button
          v-for="m in regions"
          :key="m.id"
          :data-region="m.id"
          :class="{ current: server === m.id }"
          :aria-pressed="server === m.id"
          @click="server = m.id"
        >
          {{ m.label }}
        </button>
      </div>
      <div v-if="browsing" class="grid library discover">
        <button
          v-for="x in choices"
          :key="x.id"
          :data-choice="x.id"
          class="card"
          :data-install="x.direct && !x.ready"
          :disabled="adding"
          :style="{ '--tile': x.color }"
          @click="add(x.id, x.direct && !x.ready)"
        >
          <img class="cover" :src="x.picture" alt="" @error="hide(x)" />
          <img class="badge" :src="x.icon" :alt="x.name" @error="hide(x)" />
          <div>
            <strong>{{ x.name }}</strong>
            <p>
              {{
                x.direct && !x.ready
                  ? t("添加并安装", "Add and install")
                  : t("添加到游戏库", "Add to library")
              }}
            </p>
          </div>
          <Download v-if="x.direct && !x.ready" /><Plus v-else />
        </button>
        <p v-if="catalogLoading" role="status">
          {{ t("正在加载游戏目录…", "Loading game catalog…") }}
        </p>
        <div v-else-if="!choices.length" class="no-match">
          <p>
            {{
              query
                ? t("没有匹配的游戏", "No results")
                : t(
                    "游戏素材暂不可用，请检查在线素材和代理设置。",
                    "Check artwork and proxy settings.",
                  )
            }}
          </p>
          <button v-if="!query" @click="tab = 3">
            <Settings />{{ t("设置", "Settings") }}
          </button>
        </div>
      </div>
      <TransitionGroup
        v-else-if="tab === 1"
        tag="div"
        class="grid library"
        name="tiles"
      >
        <div
          v-for="(x, i) in visible"
          class="tile"
          :key="x.id"
          :data-game="x.id"
          @contextmenu.prevent="edit(x)"
          :style="{ '--delay': Math.min(i, 6) * 28 + 'ms' }"
        >
          <button
            class="card"
            @click="choose(x)"
            :title="x.name + ' · ' + regionName(x) + ' · ' + status(x)"
            :style="{ '--tile': x.color }"
          >
            <img
              v-if="!x.video"
              class="cover"
              :src="x.picture"
              alt=""
              @error="hide(x)"
            />
            <img class="badge" :src="x.icon" :alt="x.name" @error="hide(x)" />
            <div>
              <strong>{{ x.name }}</strong>
              <p v-if="activeJob(x)">{{ jobName(x.job!.status) }}</p>
              <p v-else-if="!x.ready && !assisted(x)">
                {{
                  !x.direct && !x.source
                    ? t("待定位", "Locate game")
                    : t("待安装", "Not installed")
                }}
              </p>
              <p v-else-if="x.update" class="available">
                {{ t("有更新", "Update available") }}
              </p>
            </div>
          </button>
          <span
            v-if="server === 'all' && (x.region === 'global' || paired(x))"
            :class="['region', x.region]"
            >{{ regionName(x) }}</span
          >
          <button
            class="manage"
            :aria-label="t('管理 ', 'Manage ') + x.name + ' · ' + regionName(x)"
            @click="edit(x)"
          >
            <Ellipsis />
          </button>
        </div>
        <div v-if="!visible.length" key="empty" class="no-match">
          <p>
            {{
              libraryLoading
                ? t("正在加载游戏…", "Loading games…")
                : query
                  ? t("没有匹配的游戏", "No results")
                  : t("还没有添加这个区服的游戏", "No games in this region")
            }}
          </p>
          <button v-if="!query" @click="openPicker">
            <Plus />{{ t("添加游戏", "Add game") }}
          </button>
        </div>
      </TransitionGroup>
      <template v-if="tab === 2">
        <div class="row path-row">
          <FolderOpen /><span :title="data.gamesDir"
            >{{ t("新游戏安装到 ", "New games in ") }}{{ data.gamesDir }}</span
          >
          <button @click="tab = 3">{{ t("更改", "Change") }}</button>
        </div>
        <div v-if="!data.rows.length" class="no-match">
          <p>
            {{
              libraryLoading
                ? t("正在加载游戏…", "Loading games…")
                : t("暂无下载或更新任务", "No downloads or updates")
            }}
          </p>
          <button class="primary browse-games" @click="tab = 1">
            <LayoutGrid />{{ t("前往游戏库", "Browse games") }}
          </button>
        </div>
        <div
          v-for="x in [
            ...updates,
            ...data.rows.filter((x) => !x.ready || !x.update),
          ]"
          :key="x.id"
          class="entry row"
        >
          <div class="fill">
            <strong
              >{{ x.name }}
              <span :class="['region', x.region]">{{
                regionName(x)
              }}</span></strong
            >
            <p>
              {{ x.local && x.update ? x.local + " → " + x.remote : status(x) }}
              {{ x.pre ? " · " + t("可预下载 ", "Preload ") + x.pre : "" }}
            </p>
          </div>
          <div v-if="x.job" class="job">
            <progress
              :value="
                x.job.stage === 'manifest' && x.job.status === 'running'
                  ? undefined
                  : x.job.done
              "
              :max="x.job.total"
            />
            <p>
              {{
                x.job.status === "running" && x.job.stage === "manifest"
                  ? t("读取官方清单", "Fetching manifest")
                  : jobName(x.job.status)
              }}
              <template v-if="x.job.total > 1">
                · {{ bytes(x.job.done) }} / {{ bytes(x.job.total) }}</template
              >
              {{ x.job.error }}
              <span v-if="x.job.root" class="job-path" :title="x.job.root">{{
                x.job.root
              }}</span>
            </p>
          </div>
          <template
            v-if="
              x.job &&
              ['queued', 'running', 'paused', 'error'].includes(x.job.status)
            "
            ><button
              v-if="['paused', 'error'].includes(x.job.status)"
              @click="refresh('resume', { id: x.id })"
            >
              <Play /></button
            ><button v-else @click="refresh('pause', { id: x.id })">
              <Pause /></button
            ><button @click="refresh('cancel', { id: x.id })"><X /></button
          ></template>
          <button
            v-else-if="x.direct || x.source"
            class="direct"
            @click="downloadGame(x)"
          >
            <Download />{{ installLabel(x) }}
          </button>
          <button v-else-if="!x.ready && !assisted(x)" @click="locate(x)">
            <FolderOpen />{{ t("定位游戏", "Locate game") }}
          </button>
          <button
            v-if="x.official && !activeJob(x)"
            @click="start(x, true)"
            :disabled="!!launching"
          >
            {{ t("官方启动器", "Launcher") }}<ArrowUpRight /></button
          ><button
            v-else-if="
              !x.direct && !x.source && !x.official && x.site && !activeJob(x)
            "
            @click="call('site', { id: x.id })"
          >
            <Globe />{{ t("官网", "Website") }}</button
          ><button @click="edit(x)"><SlidersHorizontal /></button></div
      ></template>
      <template v-if="tab === 3">
        <div
          v-for="key in ['gamesDir', 'cacheDir'] as const"
          class="row entry storage"
          :key="key"
        >
          <div class="fill">
            <strong>{{
              key === "gamesDir"
                ? t("游戏安装目录", "Installation folder")
                : t("下载缓存目录", "Download cache")
            }}</strong>
            <p :title="data[key]">{{ data[key] }}</p>
          </div>
          <button @click="refresh('storage', { key, reset: true })">
            {{ t("恢复默认", "Reset") }}
          </button>
          <button @click="refresh('storage', { key })">
            <FolderOpen />{{ t("更改", "Change") }}
          </button>
        </div>
        <p>
          {{
            t(
              "更改目录仅影响后续任务。原安装保留，缓存被清理后需要重新下载未完成的文件。",
              "Folder changes apply to future jobs. Clearing cache interrupts partial downloads.",
            )
          }}
        </p>

        <label class="entry row"
          >{{ t("减少动效", "Reduce motion")
          }}<input type="checkbox" v-model="data.reduced" @change="prefs"
        /></label>
        <label class="entry row"
          >{{ t("界面语言", "Language")
          }}<select v-model="data.lang" @change="prefs">
            <option value="zh">简体中文</option>
            <option value="en">English</option>
          </select></label
        >
        <label class="entry row"
          >{{ t("启动时检查月港更新", "Check LunaPort on startup") }}
          <input type="checkbox" v-model="data.launcherAuto" @change="prefs" />
        </label>
        <div class="entry row">
          <div>
            LunaPort v{{ data.version }}
            <strong v-if="newer"> → v{{ newer }}</strong>
            <p role="status">
              {{
                updateStatus ||
                t("从 GitHub 获取便携版", "Portable releases from GitHub")
              }}
            </p>
          </div>
          <div class="row">
            <button :disabled="updateBusy" @click="launcherUpdate()">
              {{ t("检查更新", "Check now") }}
            </button>
            <button
              v-if="newer"
              :disabled="updateBusy"
              @click="launcherUpdate(true)"
            >
              {{ updateLabel }}
            </button>
          </div>
        </div>
        <details class="network" v-if="networkDraft">
          <summary>
            {{ t("网络代理", "Proxy settings")
            }}<span>{{
              t(
                "月港更新、国服、外服与自定义游戏",
                "Launcher and game downloads",
              )
            }}</span>
          </summary>
          <div class="row route" v-for="scope in proxyScopes" :key="scope.key">
            <span>{{ scope.name }}</span>
            <select
              v-model="networkDraft[scope.key].mode"
              :aria-label="scope.name"
              :data-proxy="scope.key"
            >
              <option value="direct">{{ t("直连", "Direct") }}</option>
              <option value="system">{{ t("跟随系统", "System") }}</option>
              <option value="custom">{{ t("自定义", "Custom") }}</option>
            </select>
            <input
              v-if="networkDraft[scope.key].mode === 'custom'"
              :aria-label="scope.name + ' ' + t('代理地址', 'proxy URL')"
              maxlength="300"
              v-model.trim="networkDraft[scope.key].address"
              placeholder="http://127.0.0.1:7890"
              spellcheck="false"
            />
          </div>
          <p>
            {{
              t(
                "支持 HTTP、HTTPS 和 SOCKS5，无需填写账号密码。仅影响版本检查和下载，不修改游戏内网络。",
                "HTTP, HTTPS or SOCKS5 without authentication. Applies to checks and downloads only.",
              )
            }}
          </p>
          <button
            class="primary save-network"
            :disabled="savingNetwork"
            @click="saveNetwork"
          >
            {{ t("保存网络设置", "Save network settings") }}
          </button>
        </details>
        <label class="entry row"
          >{{
            t(
              "启动游戏后收起到系统托盘",
              "Hide to tray after launching a game",
            )
          }}<input type="checkbox" v-model="data.trayOnLaunch" @change="prefs"
        /></label>
        <label class="entry row"
          >{{ t("启动时检查游戏更新", "Check for updates on startup")
          }}<input type="checkbox" v-model="data.auto" @change="prefs"
        /></label>
        <label class="entry row"
          >{{
            t(
              "首次检查时自动下载自定义清单更新",
              "Auto-download custom manifests on first check",
            )
          }}<input type="checkbox" v-model="data.managed" @change="prefs"
        /></label>
        <label class="entry row"
          >{{ t("加载在线游戏图标、背景和公告", "Use online artwork and news")
          }}<input type="checkbox" v-model="data.art" @change="prefs"
        /></label>
        <p>
          {{
            t(
              "缺少有效图标或背景的游戏不会显示。可重新扫描以重试。",
              "Missing artwork hides a game. Scan to retry.",
            )
          }}
        </p>
        <div v-for="x in incomplete" class="row entry">
          <span>{{ x.name }}</span><button @click="edit(x)">
            {{ t("补充自定义素材", "Set custom artwork") }}
          </button>
        </div>
        <p>
          LunaPort　{{ t("启动器版本", "Launcher version") }} v{{
            data.version
          }}　 ·　GPL-3.0
        </p>
      </template>
    </section>
    <div class="veil" v-if="picking" @mousedown.self="picking = false">
      <form class="picker" @submit.prevent>
        <div class="row">
          <h2>{{ t("添加游戏", "Add game") }}</h2>
          <span class="fill"></span
          ><button type="button" @click="picking = false"><X /></button>
        </div>
        <div class="row servers">
          <button
            type="button"
            :class="{ current: pickServer === 'cn' }"
            @click="pickServer = 'cn'"
          >
            {{ t("国服", "CN") }}</button><button
            type="button"
            :class="{ current: pickServer === 'global' }"
            @click="pickServer = 'global'"
          >
            {{ t("外服", "Global") }}
          </button>
        </div>
        <label class="find"
          ><Search /><input
            autofocus
            v-model="search"
            :placeholder="t('搜索游戏或厂商', 'Search games or publishers')"
        /></label>
        <div class="grid">
          <button
            type="button"
            v-for="x in choices"
            :key="x.id"
            :data-choice="x.id"
            class="card"
            :style="{ '--tile': x.color }"
            @click="add(x.id)"
          >
            <img
              v-if="!x.video"
              class="cover"
              :src="x.picture"
              alt=""
              @error="hide(x)"
            />
            <img class="badge" :src="x.icon" :alt="x.name" @error="hide(x)" />
            <div>
              <strong>{{ x.name }}</strong>
              <p>
                {{
                  x.direct
                    ? regionName(x) + " · " + t("可安装", "Install available")
                    : t("定位游戏", "Local game")
                }}
              </p>
            </div>
            <Plus />
          </button>
        </div>
        <p v-if="catalogLoading" role="status">
          {{ t("正在加载游戏目录…", "Loading game catalog…") }}
        </p>
        <p v-else-if="!choices.length">
          {{
            t(
              "没有其他匹配的游戏，可手动添加本地程序。",
              "No more matches. Add a local game below.",
            )
          }}
        </p>
        <button type="button" class="custom primary" @click="edit()">
          <FolderOpen />{{
            t("自定义游戏 · EXE 或清单", "Custom game · EXE or manifest")
          }}
        </button>
      </form>
    </div>
    <div class="veil" v-if="draft" @mousedown.self="draft = null">
      <form @submit.prevent="save">
        <div class="row">
          <h2>
            {{
              draft.id ? t("游戏设置", "Configure") : t("添加游戏", "Add game")
            }}
          </h2>
          <span class="fill"></span
          ><button type="button" @click="draft = null"><X /></button>
        </div>
        <div v-if="draft.id" class="row">
          <span :class="['region', draft.region]">{{ regionName(draft) }}</span>
          <strong>{{ draft.name }}</strong>
          <span class="fill"></span>
          <button
            v-if="draft.ready"
            class="danger"
            type="button"
            :disabled="
              !!draft.job &&
              ['queued', 'running', 'paused'].includes(draft.job.status)
            "
            @click="uninstall"
          >
            {{
              draft.managedInstall
                ? t("卸载游戏", "Uninstall")
                : t("系统卸载 ↗", "Windows uninstall ↗")
            }}
          </button>
        </div>
        <label
          >{{ t("游戏名称", "Game name")
          }}<input required maxlength="60" v-model="draft.name"
        /></label>
        <label
          v-for="key in ['exe', 'launcher', 'iconPath', 'bg'] as const"
          v-show="key !== 'iconPath' || draft.custom || !draft.id"
          >{{
            {
              exe: t("游戏程序", "Game EXE"),
              launcher: t("官方启动器", "Launcher EXE"),
              bg: t("背景图片或视频", "Image or video"),
              iconPath: t(
                "游戏图标（默认从游戏 EXE 提取）",
                "Icon (defaults to game EXE)",
              ),
            }[key]
          }}
          <div class="row">
            <input
              v-model="draft[key]"
              :placeholder="t('可选', 'Optional')"
              readonly
            /><button type="button" @click="draft[key] = ''"><X /></button
            ><button type="button" @click="pick(key)">
              <FolderOpen />
            </button></div
        ></label>
        <template
          v-if="
            (draft.id === 'nte' || draft.id === 'endfield') &&
            (draft.canAssist || draft.assist || draft.launcher || draft.exe)
          "
        >
          <label>
            <span class="row">
              <input type="checkbox" v-model="draft.assist" />
              {{ t("托管启动（实验性）", "Assisted launch (beta)") }}
            </span>
          </label>
          <p>
            {{
              t(
                "月港会尝试点击官方「开始游戏」并收起启动器。可能短暂显示窗口或请求 Windows 授权。登录和更新请在官方窗口完成。",
                "LunaPort tries to click Play and minimize the launcher. Its window or a Windows permission prompt may appear. Complete sign-in and updates there.",
              )
            }}
          </p>
        </template>
        <template v-if="!draft.id || draft.custom"
          ><p>
            {{
              t(
                "需要有效图标和背景才会显示在游戏库中。",
                "An icon and background are required for display.",
              )
            }}
          </p>
        </template>
        <template v-if="!draft.direct">
          <label
            >{{ t("托管更新清单（可选）", "Managed manifest (optional)")
            }}<input
              type="url"
              v-model="draft.source"
              placeholder="https://…/manifest.json"
          /></label>
          <p>
            {{
              t(
                "清单可提供可执行程序，只使用你信任的来源。",
                "Manifests can distribute executable code. Trust the publisher first.",
              )
            }}
          </p></template
        >
        <div class="row">
          <button
            v-if="!draft.id"
            type="button"
            @click="
              call('import').then((d) => {
                if (d) draft = d;
              })
            "
          >
            <FileUp />{{ t("导入配置", "Import") }}</button
          ><template v-if="draft.id"
            ><button type="button" @click="remove">
              {{ t("移出游戏库", "Remove from library") }}</button
            ><button
              v-if="draft.custom"
              type="button"
              @click="call('export', { id: draft.id })"
            >
              {{ t("导出配置", "Export") }}
            </button></template
          ><span class="fill"></span
          ><button class="primary"><Check />{{ t("保存", "Save") }}</button>
        </div>
      </form>
    </div>
  </main>
  <div class="toast" v-if="msg">{{ msg }}</div>
</template>
