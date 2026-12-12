const { createHash } = require("node:crypto");
const { zstdDecompressSync } = require("node:zlib");
const { query } = require("./catalog.cjs");
const { relative } = require("./update.cjs");
const md5 = (b) => createHash("md5").update(b).digest("hex");
const checksum = (s) => /^[0-9a-f]{32}$/.test(s);
function number(n) {
  const v = Number(n);
  if (!Number.isSafeInteger(v) || v < 0) throw Error("清单数值无效");
  return v;
}
// 只解码资源清单使用的 protobuf 字段，跳过未使用的 64 位指纹。
function fields(b, read) {
  let i = 0;
  function int() {
    let n = 0;
    for (let k = 0; k < 10 && i < b.length; k++) {
      const c = b[i++];
      n += (c & 127) * 2 ** (7 * k);
      if (c < 128) return n;
    }
    throw Error("清单整数截断");
  }
  while (i < b.length) {
    const key = int(),
      field = key >>> 3;
    if (!field) throw Error("清单字段无效");
    switch (key & 7) {
      case 0:
        read(field, int());
        break;
      case 1:
        i += 8;
        break;
      case 2: {
        const len = number(int());
        if (i + len > b.length) throw Error("清单字段截断");
        read(field, b.subarray(i, i + len));
        i += len;
        break;
      }
      case 5:
        i += 4;
        break;
      default:
        throw Error("不支持的清单格式");
    }
    if (i > b.length) throw Error("清单数据越界");
  }
}
function parse(raw, cdn) {
  const files = [];
  fields(raw, (key, b) => {
    if (key !== 1) return;
    const f = { chunks: [], size: 0, cdn };
    let directory = false;
    fields(b, (k, v) => {
      if (k === 1) f.path = v.toString();
      if (k === 2) {
        const c = { offset: 0 };
        fields(v, (n, x) => {
          if (n === 1) c.name = x.toString();
          if (n === 2) c.md5 = x.toString();
          if (n === 3) c.offset = number(x);
          if (n === 4) c.packed = number(x);
          if (n === 5) c.size = number(x);
        });
        if (
          !/^[a-f0-9_]+$/.test(c.name) ||
          !checksum(c.md5) ||
          !c.packed ||
          !c.size ||
          c.size > 128 * 1024 ** 2
        )
          throw Error("无效资源块");
        f.chunks.push(c);
      }
      if (k === 3) directory = !!v;
      if (k === 4) f.size = number(v);
      if (k === 5) f.md5 = v.toString();
    });
    if (directory) return;
    f.path = relative(f.path.replaceAll("\\", "/"));
    let pos = 0;
    for (const c of f.chunks) {
      if (pos !== c.offset) throw Error("资源块位置错误");
      pos += c.size;
    }
    if (pos !== f.size || !checksum(f.md5))
      throw Error("文件清单不完整 " + f.path);
    files.push(f);
  });
  return files;
}
function address(cdn, name) {
  const u = new URL(
    cdn.url_prefix.replace(/\/$/, "") + "/" + name + (cdn.url_suffix || ""),
  );
  if (
    u.protocol !== "https:" ||
    cdn.encryption !== 0 ||
    cdn.compression !== 1 ||
    !/^[-\w]+$/.test(name)
  )
    throw Error("不支持的分发方式");
  return u;
}
async function payload(cdn, name, packed, size, hash, signal, request = fetch) {
  const r = await request(address(cdn, name), {
    redirect: "error",
    signal: AbortSignal.any([signal, AbortSignal.timeout(120000)]),
  });
  if (!r.ok) throw Error("资源 HTTP " + r.status);
  const parts = [];
  let length = 0;
  for await (const b of r.body) {
    if ((length += b.length) > packed) throw Error("压缩包超出清单大小");
    parts.push(b);
  }
  if (length !== packed) throw Error("压缩包不完整");
  const raw = zstdDecompressSync(Buffer.concat(parts), {
    maxOutputLength: size,
  });
  if (raw.length !== size || md5(raw) !== hash) throw Error("资源校验失败");
  return raw;
}
async function section(m, signal, request = fetch) {
  const meta = m.manifest;
  const size = number(meta.uncompressed_size),
    packed = number(meta.compressed_size);
  if (Math.max(size, packed) > 96 * 1024 ** 2) throw Error("清单过大");
  const raw = await payload(
    m.manifest_download,
    meta.id,
    packed,
    size,
    meta.checksum,
    signal,
    request,
  );
  const files = parse(raw, m.chunk_download);
  if (
    files.reduce((sum, f) => sum + f.size, 0) !==
    number(m.stats.uncompressed_size)
  )
    throw Error("资源清单容量不符");
  return files;
}
async function plan(game, signal, request = fetch) {
  const global = game.region === "global";
  const { game_branches } = await query("getGameBranches", global, request);
  const branch = game_branches.find(
    (x) =>
      x.game.biz === game.biz &&
      (!game.branchId || x.game.id === game.branchId),
  )?.main;
  if (!branch) throw Error("当前区服无可用分支");
  const host = global ? "sg-public-api.hoyoverse.com" : "api-takumi.mihoyo.com";
  const params = new URLSearchParams({
    package_id: branch.package_id,
    branch: branch.branch,
    password: branch.password,
  });
  const r = await request(
    "https://" + host + "/downloader/sophon_chunk/api/getBuild?" + params,
    {
      redirect: "error",
      signal: AbortSignal.any([signal, AbortSignal.timeout(15000)]),
    },
  );
  const { data } = await r.json();
  if (!data?.tag || data.tag !== branch.tag)
    throw Error("分支与资源版本不一致");
  const files = [];
  const categories = ["hi3", "hi3-global"].includes(game.id)
    ? ["game", "asb"]
    : ["game", "zh-cn"];
  for (const key of categories) {
    const m = data.manifests.find((x) => x.matching_field === key);
    if (!m) throw Error("缺少资源分类 " + key);
    files.push(...(await section(m, signal, request)));
  }
  return { version: data.tag, files };
}
module.exports = { plan, parse, payload, section, md5 };
