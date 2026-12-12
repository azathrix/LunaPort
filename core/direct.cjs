const fs = require("node:fs");
const path = require("node:path");
const { createHash } = require("node:crypto");
const { parentPort, workerData } = require("node:worker_threads");
const { pipeline } = require("node:stream/promises");
const { file, compare } = require("./catalog.cjs");
const { relative } = require("./update.cjs");
const sophon = require("./sophon.cjs");
const { prepare, space, checkPart, publish } = require("./storage.cjs");
const { network, workerResolve } = require("./network.cjs");
const { resourceIndex } = require("./kuro.cjs");
const entrypoints = {
  "genshin-global": "GenshinImpact.exe",
  "rail-global": "StarRail.exe",
  "zzz-global": "ZenlessZoneZero.exe",
  genshin: "YuanShen.exe",
  rail: "StarRail.exe",
  zzz: "ZenlessZoneZero.exe",
  hi3: "BH3.exe",
  "hi3-global": "BH3.exe",
  wuwa: "Wuthering Waves.exe",
  "wuwa-global": "Wuthering Waves.exe",
};
async function waves(signal, id = "wuwa", request = fetch) {
  const get = async (address) => {
    const r = await request(address, {
      redirect: "error",
      signal: AbortSignal.any([signal, AbortSignal.timeout(20000)]),
    });
    if (!r.ok) throw Error("鸣潮清单 HTTP " + r.status);
    const parts = [];
    let size = 0;
    for await (const b of r.body) {
      if ((size += b.length) > 16 * 1024 ** 2) throw Error("清单过大");
      parts.push(b);
    }
    return Buffer.concat(parts);
  };
  const data = JSON.parse(await get(resourceIndex(id)));
  const cdn = data.cdnList
    .map((x) => new URL(x.url))
    .find(
      (u) =>
        u.protocol === "https:" &&
        u.hostname.endsWith(
          id === "wuwa-global" ? ".aki-game.net" : ".aki-game.com",
        ),
    );
  if (!cdn) throw Error("无可用的官方资源地址");
  const version = data.resourcePacks.common.version;
  const files = [];
  for (const key of data.bundles.HD.resourcePacks) {
    const p = data.resourcePacks[key];
    const address = (rel) => {
      const u = new URL(rel, cdn);
      if (u.origin !== cdn.origin) throw Error("非预期资源来源");
      return u.href;
    };
    const raw = await get(address(p.indexFile));
    if (p.version !== version || sophon.md5(raw) !== p.indexFileMd5)
      throw Error("鸣潮资源索引不匹配");
    const { resource } = JSON.parse(raw);
    if (resource.reduce((n, f) => n + f.size, 0) !== Number(p.size))
      throw Error("鸣潮索引不完整");
    for (const f of resource)
      files.push({
        path: f.dest,
        size: f.size,
        md5: f.md5,
        url: address(
          p.baseUrl + f.dest.split("/").map(encodeURIComponent).join("/"),
        ),
      });
  }
  return { version, files };
}
function inspect(id, plan, local) {
  const entry = entrypoints[id];
  const { version, files } = plan;
  if (
    !entry ||
    !/^\d+(\.\d+){1,3}$/.test(version) ||
    !files.some((f) => f.path === entry)
  )
    throw Error("版本或游戏入口不匹配");
  if (local && compare(version, local) < 0)
    throw Error("远程版本过旧，拒绝降级");
  const names = new Set();
  let total = 0;
  for (const f of files) {
    const key = relative(f.path).toLowerCase();
    if (
      names.has(key) ||
      !/^[a-f0-9]{32}$/.test(f.md5) ||
      f.size <= 0 ||
      !Number.isSafeInteger(f.size)
    )
      throw Error("资源清单无效");
    total += f.size;
    names.add(key);
  }
  if (!Number.isSafeInteger(total)) throw Error("容量异常");
  return { version, total, entry, count: files.length };
}
async function matches(p, f, signal) {
  if (!file(p) || fs.statSync(p).size !== f.size) return false;
  const h = createHash("md5");
  for await (const b of fs.createReadStream(p, { signal })) h.update(b);
  return h.digest("hex") === f.md5;
}
async function writeChunks(f, part, source, signal, tick, request) {
  const dest = await fs.promises.open(part, fs.existsSync(part) ? "r+" : "w+");
  const read = async (handle, chunk) => {
    const buf = Buffer.alloc(chunk.size);
    const { bytesRead } = await handle.read(buf, 0, chunk.size, chunk.offset);
    return bytesRead === chunk.size && sophon.md5(buf) === chunk.md5
      ? buf
      : null;
  };
  let old;
  try {
    if (source && file(source)) old = await fs.promises.open(source, "r");
    const previous = (await dest.stat()).size;
    for (const c of f.chunks) {
      signal.throwIfAborted();
      const end = c.offset + c.size;
      if (end <= previous && (await read(dest, c))) {
        tick(end);
        continue;
      }
      const bytes =
        (old && (await read(old, c))) ||
        (await sophon.payload(
          f.cdn,
          c.name,
          c.packed,
          c.size,
          c.md5,
          signal,
          request,
        ));
      if (
        (await dest.write(bytes, 0, bytes.length, c.offset)).bytesWritten !==
        c.size
      )
        throw Error("写入不完整");
      tick(end);
    }
    await dest.truncate(f.size);
  } finally {
    await dest.close();
    await old?.close();
  }
}
async function download(f, part, signal, tick, request) {
  let n = fs.statSync(part, { throwIfNoEntry: false })?.size || 0;
  if (n >= f.size) n = 0;
  const r = await request(f.url, {
    signal,
    redirect: "error",
    headers: {
      "Accept-Encoding": "identity",
      ...(n ? { Range: "bytes=" + n + "-" } : {}),
    },
  });
  if (r.status === 200) n = 0;
  else if (
    r.status !== 206 ||
    r.headers.get("content-range") !==
      "bytes " + n + "-" + (f.size - 1) + "/" + f.size
  )
    throw Error("下载失败 HTTP " + r.status);
  await pipeline(
    r.body,
    async function* (src) {
      for await (const b of src) {
        n += b.length;
        if (n > f.size) throw Error("资源超出清单大小");
        tick(n);
        yield b;
      }
    },
    fs.createWriteStream(part, { flags: n ? "a" : "w" }),
    { signal },
  );
  if (n !== f.size) throw Error("下载中断，请续传");
}
// 独立目录只存清单内文件。未完成的安装只写入工作区，切换入口由主进程负责。
function directory(root, plan, meta) {
  const key = createHash("sha256");
  for (const f of plan.files) key.update(f.path + "\0" + f.md5);
  return path.join(root, meta.version + "-" + key.digest("hex").slice(0, 16));
}
async function stage(
  root,
  plan,
  meta,
  oldExe,
  signal,
  tick,
  cache = path.join(root, ".parts"),
  request = fetch,
) {
  const base = directory(root, plan, meta);
  prepare(cache);
  let done = 0;
  for (const f of plan.files) {
    signal.throwIfAborted();
    const dest = path.join(base, relative(f.path));
    const part = path.join(cache, f.md5);
    checkPart(part);
    const old = oldExe && path.join(path.dirname(oldExe), f.path);
    const report = (n) => tick(done + n);
    if (!(await matches(dest, f, signal))) {
      fs.mkdirSync(path.dirname(dest), { recursive: true });
      if (await matches(part, f, signal)) {
        report(f.size);
      } else if (old && old !== dest && (await matches(old, f, signal)))
        await fs.promises.copyFile(old, part);
      else if (f.chunks)
        await writeChunks(f, part, old, signal, report, request);
      else await download(f, part, signal, report, request);
      if (!(await matches(part, f, signal))) {
        fs.unlinkSync(part);
        throw Error("资源校验失败 " + f.path);
      }
      signal.throwIfAborted();
      await publish(part, dest, signal, (p) => matches(p, f, signal));
    }
    tick((done += f.size));
  }
  return path.join(base, meta.entry);
}
async function work({ game, root, cache }, request) {
  const controller = new AbortController();
  const { signal } = controller;
  parentPort.on("message", (msg) => {
    if (msg === "stop") controller.abort();
  });
  const plan = ["wuwa", "wuwa-global"].includes(game.id)
    ? await waves(signal, game.id, request)
    : await sophon.plan(game, signal, request);
  const meta = inspect(game.id, plan, game.local);
  const dir = directory(root, plan, meta);
  meta.remaining = plan.files.reduce(
    (n, f) =>
      n +
      (fs.statSync(path.join(dir, f.path), { throwIfNoEntry: false })?.size ===
      f.size
        ? 0
        : f.size),
    0,
  );
  signal.throwIfAborted();
  prepare(root);
  prepare(cache);
  space(
    root,
    cache,
    meta.remaining,
    plan.files.reduce((max, f) => Math.max(max, f.size), 0),
  );
  parentPort.postMessage({ meta });
  let time = 0;
  const exe = await stage(
    root,
    plan,
    meta,
    game.exe,
    signal,
    (done) => {
      if (Date.now() - time > 200 || done === meta.total) {
        time = Date.now();
        parentPort.postMessage({ done });
      }
    },
    cache,
    request,
  );
  parentPort.postMessage({ exe, version: meta.version });
}
if (parentPort && workerData?.direct) {
  const connection = network(workerData.proxy || { mode: "direct" }, (url) =>
    workerResolve(parentPort, url),
  );
  work(workerData, connection.request)
    .catch((e) => parentPort.postMessage({ error: e.message }))
    .finally(async () => {
      parentPort.close();
      await connection.close();
    });
}
module.exports = { entrypoints, inspect, stage, waves };
