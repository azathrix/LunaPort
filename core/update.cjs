const fs = require("node:fs");
const path = require("node:path");
const { createHash } = require("node:crypto");
const { pipeline } = require("node:stream/promises");
const { prepare, space, checkPart, publish } = require("./storage.cjs");
const { compare, file } = require("./catalog.cjs");

function url(s) {
  const u = new URL(s);
  if (u.protocol !== "https:" || u.username || u.password)
    throw Error("仅支持 HTTPS 地址");
  return u.href;
}
function relative(name) {
  if (
    typeof name !== "string" ||
    name
      .split("/")
      .some(
        (x) =>
          !x ||
          /[\\<>:"|?*\x00-\x1f]/.test(x) ||
          /[. ]$/.test(x) ||
          /^(con|prn|aux|nul|com\d|lpt\d)(\.|$)/i.test(x),
      )
  )
    throw Error("清单路径不安全");
  return name;
}
function validate(data, source) {
  const { version, entry, files } = data;
  if (
    typeof version !== "string" ||
    !/^\d{1,8}(\.\d{1,8}){1,3}$/.test(version) ||
    !Array.isArray(files) ||
    !files.length ||
    files.length > 20000
  )
    throw Error("无效版本或文件列表");
  const names = new Set();
  const list = files.map((f) => {
    const name = relative(f.path);
    if (typeof f.url !== "string" || !f.url.trim()) throw Error("缺少下载地址");
    const address = url(new URL(f.url, source));
    if (
      new URL(address).origin !== new URL(source).origin ||
      names.has(name.toLowerCase()) ||
      !Number.isSafeInteger(f.size) ||
      f.size <= 0 ||
      !/^[a-f0-9]{64}$/.test(f.sha256)
    )
      throw Error("文件来源、大小、路径或哈希无效");
    names.add(name.toLowerCase());
    return { path: name, url: address, size: f.size, sha256: f.sha256 };
  });
  if (!list.some((f) => f.path === entry && /\.exe$/i.test(entry)))
    throw Error("清单缺少入口 EXE");
  return {
    version,
    entry,
    files: list,
    total: list.reduce((n, f) => n + f.size, 0),
  };
}
async function manifest(source, request = fetch) {
  const r = await request(url(source), {
    redirect: "error",
    signal: AbortSignal.timeout(15000),
  });
  if (!r.ok) throw Error("清单 HTTP " + r.status);
  const chunks = [];
  let n = 0;
  for await (const b of r.body) {
    if ((n += b.length) > 8 * 1024 * 1024) throw Error("清单过大");
    chunks.push(b);
  }
  return validate(JSON.parse(Buffer.concat(chunks)), source);
}
async function hash(p, signal) {
  const h = createHash("sha256");
  for await (const b of fs.createReadStream(p, { signal })) h.update(b);
  return h.digest("hex");
}
// 每个清单使用独立目录，完整校验前不切换入口，也不覆盖用户原目录。
async function install(root, m, old, signal, tick, request = fetch, cache) {
  if (old && compare(m.version, old) < 0) throw Error("拒绝降级");
  const key = createHash("sha256").update(JSON.stringify(m)).digest("hex");
  const base = path.join(root, key);
  const tmp = cache || path.join(root, key + ".partial");
  const previous = fs.existsSync(root)
    ? fs.readdirSync(root).filter((k) => k !== key && /^[a-f0-9]{64}$/.test(k))
    : [];
  prepare(root);
  prepare(tmp);
  const missing = m.files.filter(
    (f) =>
      fs.statSync(path.join(base, f.path), { throwIfNoEntry: false })?.size !==
      f.size,
  );
  space(
    root,
    tmp,
    missing.reduce((n, f) => n + f.size, 0),
    missing.reduce((n, f) => Math.max(n, f.size), 0),
  );
  let done = 0;
  for (const f of m.files) {
    signal.throwIfAborted();
    const dest = path.join(base, f.path);
    const part = path.join(tmp, f.sha256);
    checkPart(part);
    const commit = () =>
      publish(
        part,
        dest,
        signal,
        async (p) => (await hash(p, signal)) === f.sha256,
      );
    fs.mkdirSync(path.dirname(dest), { recursive: true });
    if (
      file(dest) &&
      fs.statSync(dest).size === f.size &&
      (await hash(dest, signal)) === f.sha256
    ) {
      tick((done += f.size));
      continue;
    }
    // 复用本游戏已校验的文件。复制后重新验证，避免两个版本共享可写文件。
    let reused = false;
    for (const dir of previous) {
      const candidate = path.join(root, dir, f.path);
      if (
        !file(candidate) ||
        fs.statSync(candidate).size !== f.size ||
        (await hash(candidate, signal)) !== f.sha256
      )
        continue;
      await fs.promises.copyFile(candidate, part);
      if ((await hash(part, signal)) !== f.sha256)
        throw Error("复制文件验证失败");
      await commit();
      tick((done += f.size));
      reused = true;
      break;
    }
    if (reused) continue;
    let start = fs.statSync(part, { throwIfNoEntry: false })?.size || 0;
    if (start > f.size) {
      fs.truncateSync(part);
      start = 0;
    }
    if (start < f.size) {
      const r = await request(f.url, {
        signal: AbortSignal.any([signal, AbortSignal.timeout(3600000)]),
        redirect: "error",
        headers: {
          "Accept-Encoding": "identity",
          ...(start ? { Range: "bytes=" + start + "-" } : {}),
        },
      });
      if (r.status === 200) start = 0;
      else if (
        r.status !== 206 ||
        r.headers.get("content-range") !==
          "bytes " + start + "-" + (f.size - 1) + "/" + f.size
      )
        throw Error("下载响应异常 " + r.status);
      await pipeline(
        r.body,
        async function* (src) {
          for await (const b of src) {
            start += b.length;
            if (start > f.size) throw Error("文件超出清单大小");
            tick(done + start);
            yield b;
          }
        },
        fs.createWriteStream(part, { flags: start ? "a" : "w" }),
        { signal },
      );
    }
    if (start !== f.size) throw Error("下载不完整");
    if ((await hash(part, signal)) !== f.sha256) {
      fs.unlinkSync(part);
      throw Error("SHA-256 校验失败");
    }
    await commit();
    tick((done += f.size));
  }
  return path.join(base, m.entry);
}
module.exports = { url, manifest, validate, install, relative };
