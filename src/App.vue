<script setup lang="ts">
import { computed, ref, watch, onMounted } from "vue";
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
} from "@lucide/vue";
type Job = {
  id: string;
  status: string;
  total: number;
  done: number;
  error?: string;
};
type Game = {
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
  gameId?: string;
  ready: boolean;
  official: boolean;
  local?: string;
  remote?: string;
  update?: boolean;
  pre?: string;
  job?: Job;
};
type State = {
  rows: Game[];
  available: Game[];
  last: string;
  managed: boolean;
  auto: boolean;
  art: boolean;
  lang: string;
  version: string;
  errors?: string[];
};
import { resolveArt, resetArt } from "./art";
const incomplete = ref<Game[]>([]);
let catalogCount = 0;
const api = (window as any).luna;
const data = ref<State>({
  rows: [],
  available: [],
  managed: false,
  auto: true,
  art: true,
  lang: "zh",
  last: "",
  version: "",
});
const tab = ref(0),
  selected = ref(""),
  query = ref(""),
  msg = ref(""),
  checking = ref(false);
const picking = ref(false),
  search = ref(""),
  loaded = ref(false);
const choices = computed(() =>
  data.value.available.filter((x) =>
    (x.name + x.brand + x.en)
      .toLowerCase()
      .includes(search.value.trim().toLowerCase()),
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
  search.value = "";
  picking.value = true;
}
async function add(id: string) {
  const r = await refresh("add", { id });
  if (!r) return;
  picking.value = false;
  selected.value = id;
  tab.value = 0;
  query.value = "";
  if (data.value.auto) void check(true);
}
async function scanGames() {
  const ids = new Set(data.value.rows.map((x) => x.id));
  const r = await refresh("scan");
  if (!r) return;
  const added = data.value.rows.filter((x) => !ids.has(x.id));
  notify(
    added.length
      ? t("已添加 ", "Added ") + added.map((x) => x.name).join("、")
      : t("没有发现新游戏", "No new games found"),
  );
  if (added.length && data.value.auto) void check(true);
}
const draft = ref<Partial<Game> | null>(null);
const g = computed(
  () =>
    data.value.rows.find((x) => x.id === selected.value) || data.value.rows[0],
);
const art = computed(() => (g.value ? g.value.picture : "./harbor.png"));
const t = (zh: string, en: string) => (data.value.lang === "en" ? en : zh);
const news = ref<{ title: string; date: string; link: string }[]>([]);
const visible = computed(() =>
  data.value.rows.filter((x) =>
    (x.name + x.en + x.brand).toLowerCase().includes(query.value.toLowerCase()),
  ),
);
const updates = computed(() => data.value.rows.filter((x) => x.update));
const tabs = computed(() => [
  t("主页", "Home"),
  t("游戏库", "Library"),
  t("更新中心", "Updates"),
]);
const bytes = (n: number) =>
  n > 1048576 ? (n / 1048576).toFixed(1) + " MB" : Math.round(n / 1024) + " KB";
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
    notify(String(e).split("Error: ").pop() || String(e));
  }
}
async function refresh(action = "load", arg?: any) {
  const result = await call(action, arg);
  if (result) {
    if (action === "scan") resetArt();
    catalogCount =
      result.rows.filter((x: Game) => !x.custom).length +
      result.available.length;
    const all: Game[] = [...result.rows, ...result.available];
    const complete = new Set<Game>();
    await Promise.all(
      all.map(async (x) => {
        const pair = await resolveArt(x, result.art);
        if (pair) {
          Object.assign(x, pair);
          complete.add(x);
        }
      }),
    );
    incomplete.value = result.rows.filter(
      (x: Game) => x.custom && !complete.has(x),
    );
    result.rows = result.rows.filter((x: Game) => complete.has(x));
    result.available = result.available.filter((x: Game) => complete.has(x));
    data.value = result;
  }
  return result;
}
async function check(silent = false) {
  if (checking.value) return;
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
function drop(e: DragEvent) {
  picking.value = false;
  const f = e.dataTransfer?.files[0];
  if (f && /\.exe$/i.test(f.name))
    draft.value = { exe: api.path(f), name: f.name.slice(0, -4) };
  else notify(t("请拖入 EXE 文件", "Drop an EXE file"));
}
function status(x: Game) {
  if (x.update) return t("可更新至 ", "Update to ") + x.remote;
  if (x.local && x.remote === x.local)
    return t("已是最新 ", "Up to date ") + x.local;
  if (x.local) return t("本地版本 ", "Local version ") + x.local;
  if (x.source) return t("托管清单", "Managed");
  if (x.ready) return t("已定位游戏", "Detected");
  if (x.official) return t("通过官方启动器管理", "Official launcher");
  return t("未关联本地程序", "Not linked");
}
function label(x: Game) {
  if (x.update && x.source) return t("下载安装", "Install");
  if (x.update && x.official) return t("前往更新", "Update via launcher");
  if (x.ready) return t("开始游戏", "Play");
  if (x.official) return t("官方启动器", "Open launcher");
  if (x.site) return t("前往官网", "Website");
  return t("配置游戏", "Configure");
}
async function run(x: Game) {
  if (x.source && x.update) {
    tab.value = 2;
    return refresh("download", { id: x.id });
  }
  if (x.official && (x.update || !x.ready))
    return call("start", { id: x.id, official: true });
  if (x.ready) return call("start", { id: x.id });
  if (x.site) return call("site", { id: x.id });
  edit(x);
}
async function prefs() {
  await refresh("prefs", {
    managed: data.value.managed,
    auto: data.value.auto,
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
watch(
  () => [g.value?.id, g.value?.gameId].join(":"),
  async () => {
    const x = g.value;
    news.value = [];
    if (x?.gameId) {
      const n = await call("news", { id: x.id });
      if (n && x.id === g.value?.id) news.value = n;
    }
  },
);
onMounted(async () => {
  api.progress((j: Job) => {
    const x = data.value.rows.find((x) => x.id === j.id);
    if (x) x.job = j;
    if (j.status === "done") void refresh();
  });
  await refresh();
  selected.value = data.value.last;
  loaded.value = true;
  api.ready(catalogCount);
  if (data.value.auto) void check(true);
});
</script>
<template>
  <div v-if="!loaded" class="boot">
    <img class="portrait" src="/avatar.png" /><img
      class="wordmark"
      src="/logo.png"
      alt="LunaPort"
    />
  </div>
  <main
    v-if="loaded"
    :style="{ '--accent': g?.color || '#ffe0a1' }"
    @dragover.prevent
    @drop.prevent="drop"
    @keydown.esc="
      draft = null;
      picking = false;
    "
  >
    <video
      v-if="g?.video"
      :key="art"
      class="wall"
      :src="art"
      @error="g && hide(g)"
      autoplay
      loop
      muted
    ></video>
    <img v-else class="wall" :src="art" :key="art" @error="g && hide(g)" />
    <div class="shade" :class="{ solid: tab }"></div>
    <header>
      <strong
        ><img class="portrait" src="/avatar.png" /><img
          class="wordmark"
          src="/logo.png"
          alt="LunaPort"
      /></strong>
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
      <button :title="t('设置', 'Settings')" @click="tab = 3">
        <Settings /></button
      ><i /> <button @click="call('window', 'min')"><Minus /></button
      ><button @click="call('window', 'max')"><Square :size="14" /></button
      ><button class="close" @click="call('window', 'close')"><X /></button>
    </header>
    <aside>
      <div class="rail">
        <button
          v-for="x in data.rows"
          :title="x.name"
          :class="{ selected: x.id === g?.id && !tab }"
          @click="choose(x)"
          :style="{ '--tile': x.color }"
        >
          <img :src="x.icon" :alt="x.name" @error="hide(x)" /><em
            v-if="x.update"
          />
        </button>
      </div>
      <button
        class="add"
        @click="openPicker"
        :title="t('添加游戏', 'Add game')"
      >
        <Plus />
      </button>
    </aside>
    <section v-if="!g && tab !== 3" class="hero">
      <div class="title">
        <small>✦　LUNAPORT</small>
        <h1>{{ t("我的游戏", "My games") }}</h1>
        <p>
          {{
            t(
              "扫描已安装的游戏，或从目录中挑选想玩的游戏。",
              "Scan your PC or choose a game to add.",
            )
          }}
        </p>
        <div class="row">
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
        v-show="!art?.includes('launcher-webstatic.mihoyo.com')"
        class="title"
      >
        <small>✦　{{ g.en }}</small>
        <h1>{{ g.name }}</h1>
        <div>{{ g.brand }}　 /　 {{ status(g) }}</div>
      </div>
      <article>
        <div class="row">
          <strong>{{
            news.length
              ? g.name + t(" · 公告", " · News")
              : t("游戏信息", "Game info")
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
          ><p>{{ status(g) }}</p>
          <button class="post" @click="edit(g)">
            {{ t("管理路径与个性化背景", "Manage paths and artwork")
            }}<ChevronRight /></button
        ></template>
      </article>
      <footer>
        <div class="row">
          <button
            v-if="g.ready || g.official"
            @click="call('folder')"
            :title="t('打开目录', 'Folder')"
          >
            <FolderOpen /></button
          ><button
            v-if="g.official"
            @click="call('start', { id: g.id, official: true })"
          >
            {{ t("官方启动器", "Launcher") }}<ArrowUpRight /></button
          ><button @click="edit(g)" :title="t('游戏设置', 'Configure')">
            <SlidersHorizontal />
          </button>
        </div>
        <button class="launch" @click="run(g)">
          <Play fill="currentColor" />{{ label(g) }}
        </button>
        <small>{{
          g.pre
            ? t("可预下载 ", "Preload ") + g.pre
            : g.remote
              ? t("最新版本 ", "Latest ") + g.remote
              : g.source
                ? "SHA-256"
                : g.brand
        }}</small>
      </footer>
    </section>
    <section v-else class="panel">
      <div class="row bar">
        <h2>{{ tabs[tab] || t("设置", "Settings") }}</h2>
        <span class="fill"></span>
        <template v-if="tab === 1"
          ><label class="find"
            ><Search /><input
              v-model="query"
              :placeholder="t('搜索游戏或厂商', 'Search')"
          /></label>
          <button @click="scanGames"><ScanLine />{{ t("扫描", "Scan") }}</button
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
            v-if="
              data.rows.some(
                (x) => x.official && !x.custom && (!x.local || x.update),
              )
            "
            @click="call('officialAll', { ids: data.rows.map((x) => x.id) })"
          >
            {{ t("批量打开官方启动器", "Open launchers") }}</button
          ><button
            class="primary"
            :disabled="!updates.some((x) => x.source)"
            @click="refresh('all', { ids: data.rows.map((x) => x.id) })"
          >
            <Download />{{ t("更新所有托管游戏", "Update managed games") }}
          </button></template
        >
      </div>
      <div v-if="tab === 1" class="grid">
        <button
          v-for="x in visible"
          class="card"
          :key="x.id"
          @click="choose(x)"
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
            <p>{{ status(x) }}</p>
          </div>
          <ChevronRight />
        </button>
        <p v-if="!visible.length">{{ t("没有匹配的游戏", "No results") }}</p>
      </div>
      <template v-if="tab === 2">
        <p>
          {{
            t(
              "托管游戏在月港内下载并校验。其他游戏通过官方启动器更新，未查询到版本时请在官方启动器内检查。",
              "Managed downloads are verified here. Check other titles in their official launchers.",
            )
          }}
        </p>
        <div
          v-for="x in [...updates, ...data.rows.filter((x) => !x.update)]"
          :key="x.id"
          class="entry row"
        >
          <div class="fill">
            <strong>{{ x.name }}</strong>
            <p>
              {{ x.local && x.update ? x.local + " → " : "" }}{{ status(x) }}
              {{ x.pre ? " · " + t("可预下载 ", "Preload ") + x.pre : "" }}
            </p>
          </div>
          <div v-if="x.job" class="job">
            <progress :value="x.job.done" :max="x.job.total" />
            <p>
              {{ jobName(x.job.status) }} · {{ bytes(x.job.done) }} /
              {{ bytes(x.job.total) }} {{ x.job.error }}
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
            v-else-if="x.source && x.remote"
            @click="refresh('download', { id: x.id })"
          >
            {{ x.update ? t("下载更新", "Download") : t("校验修复", "Repair") }}
          </button>
          <button
            v-else-if="x.official"
            @click="call('start', { id: x.id, official: true })"
          >
            {{ t("官方启动器", "Launcher") }}<ArrowUpRight /></button
          ><button v-else-if="x.site" @click="call('site', { id: x.id })">
            <Globe />{{ t("官网", "Website") }}</button
          ><button @click="edit(x)"><SlidersHorizontal /></button></div
      ></template>
      <template v-if="tab === 3">
        <label class="entry row"
          >{{ t("界面语言", "Language")
          }}<select v-model="data.lang" @change="prefs">
            <option value="zh">简体中文</option>
            <option value="en">English</option>
          </select></label
        >
        <label class="entry row"
          >{{ t("启动时检查游戏更新", "Check for updates on startup")
          }}<input type="checkbox" v-model="data.auto" @change="prefs"
        /></label>
        <label class="entry row"
          >{{
            t(
              "首次检查时自动下载托管游戏更新",
              "Automatically download managed games on first check",
            )
          }}<input type="checkbox" v-model="data.managed" @change="prefs"
        /></label>
        <label class="entry row"
          >{{ t("加载在线游戏图标和背景", "Use online game artwork")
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
        <p>LunaPort　{{ data.version }}　 ·　GPL-3.0</p>
      </template>
    </section>
    <div class="veil" v-if="picking" @mousedown.self="picking = false">
      <form class="picker" @submit.prevent>
        <div class="row">
          <h2>{{ t("添加游戏", "Add game") }}</h2>
          <span class="fill"></span
          ><button type="button" @click="picking = false"><X /></button>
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
              <p>{{ x.brand }}</p>
            </div>
            <Plus />
          </button>
        </div>
        <p v-if="!choices.length">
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
        <template v-if="!draft.id || draft.custom"
          ><p>
            {{
              t(
                "需要有效图标和背景才会显示在游戏库中。",
                "An icon and background are required for display.",
              )
            }}
          </p>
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
              {{ t("移除", "Remove") }}</button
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
