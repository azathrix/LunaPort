const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const { createHash } = require("node:crypto");
const { repo, latest } = require("../site/releases.mjs");
const { download, configureSession } = require("../core/launcher.cjs");
const { checkLauncher, fromPage } = require("../core/release-page.cjs");
const body = Buffer.from("test only");
const hash = createHash("sha256").update(body).digest("hex");
function release(v) {
  const name = "LunaPort-" + v + "-x64.exe";
  return {
    tag_name: "v" + v,
    prerelease: v.includes("-rc."),
    assets: [
      {
        state: "uploaded",
        name,
        size: body.length,
        digest: "sha256:" + hash,
        browser_download_url: repo + "/releases/download/v" + v + "/" + name,
      },
    ],
  };
}
const mock =
  (...list) =>
  async () =>
    Response.json(list);

const prefix = "/azathrix/LunaPort/releases";
function section(v, label = "Pre-release") {
  return (
    '<section id="release-v' +
    v +
    '"><a href="' +
    prefix +
    "/tag/v" +
    v +
    '">LunaPort</a><span>' +
    label +
    "</span><relative-time></relative-time></section>"
  );
}
const version = "1.0.0-rc.10";
const exe = release(version).assets[0];
const assetRow =
  '<li><a href="' +
  new URL(exe.browser_download_url).pathname +
  '">EXE</a><span>sha256:' +
  hash +
  "</span><span>110 MB</span></li>";

test("网页中 RC10 在 RC9 后面，跨页选最高版本且不请求 API", async () => {
  const calls = [];
  const request = async (url, options) => {
    calls.push(url);
    if (url === repo + "/releases")
      return new Response(
        section("1.0.0-rc.9") + '<a href="' + prefix + '?page=2">Next</a>',
      );
    if (url.endsWith("?page=2"))
      return new Response(section(version) + section("1.0.0-rc.11", "Draft"));
    if (url === repo + "/releases/expanded_assets/v" + version)
      return new Response(
        "<li><span>sha256:" + "a".repeat(64) + "</span></li>" + assetRow,
      );
    assert.equal(url, exe.browser_download_url);
    assert.equal(options.method, "HEAD");
    return new Response(null, {
      headers: { "content-length": String(body.length) },
    });
  };
  const candidate = await checkLauncher(request, "1.0.0-rc.9");
  assert.deepEqual(candidate, await latest(mock(release(version))));
  assert.equal(calls.length, 4);
  assert.equal(await checkLauncher(request, version), null);
  assert.equal(await checkLauncher(request, "1.0.0"), null);
  assert.equal(calls.length, 8);
});

test("网页模式从 RC10 升级到正式版，正式版跳过后续 RC", async () => {
  const stable = "1.0.0";
  const html = section(version) + section(stable, "Latest");
  const request = async (url, options) => {
    if (options.method === "HEAD")
      return new Response(null, {
        headers: { "content-length": String(body.length) },
      });
    return new Response(
      url.endsWith("/releases") ? html : assetRow.replaceAll(version, stable),
    );
  };
  assert.deepEqual(
    await fromPage(request, version),
    await latest(mock(release(stable))),
  );
  assert.equal(
    await fromPage(
      async () => new Response(section("1.0.1-rc.1") + html),
      stable,
    ),
    null,
  );
});

test("网页模式不使用正文链接、错误渠道或其他附件的摘要", async () => {
  const hidden = section(version).replace(
    "</section>",
    '<a href="' + prefix + '/tag/v8.0.0">Other</a></section>',
  );
  assert.equal(
    await fromPage(
      async () => new Response(hidden + section("2.0.0")),
      "1.0.0",
    ),
    null,
  );
  for (const row of [
    assetRow.replace(prefix, "https://example.org" + prefix),
    assetRow.replace(hash, "bad"),
    assetRow.replace(hash, "") + "<li><span>sha256:" + hash + "</span></li>",
    assetRow + assetRow,
    assetRow,
  ]) {
    await assert.rejects(
      fromPage(async (url, options) => {
        if (options.method === "HEAD") return new Response(null);
        return new Response(url.endsWith("/releases") ? section(version) : row);
      }, "1.0.0-rc.9"),
      /Invalid GitHub asset/,
    );
  }
});

test("GitHub 页面结构改变时使用原 API，保留限流信息", async () => {
  const request = async (url) =>
    url.startsWith(repo)
      ? new Response("<html></html>")
      : Response.json([release(version)]);
  assert.equal((await checkLauncher(request, "1.0.0-rc.9")).version, version);
  await assert.rejects(
    checkLauncher(
      async () =>
        new Response(null, {
          status: 429,
          headers: { "x-ratelimit-reset": "12345" },
        }),
      "1.0.0-rc.9",
    ),
    /GitHub rate limit 12345/,
  );
});
test("stable and preview channels, no downgrade", async () => {
  const request = mock(
    release("1.1.0-rc.10"),
    release("1.1.0-rc.2"),
    release("1.0.0"),
    { ...release("2.0.0"), draft: true },
  );
  assert.equal((await latest(request)).version, "1.0.0");
  assert.equal(await latest(request, "1.0.0"), null);
  assert.equal((await latest(request, "1.1.0-rc.3")).version, "1.1.0-rc.10");
  assert.equal(
    (await latest(mock(release("1.0.0")), "1.0.0-rc.3")).version,
    "1.0.0",
  );
  assert.equal(await latest(mock()), null);
  assert.equal((await latest(mock(release("1.0.0-rc.3")))).rc, true);
});
test("reject untrusted release assets and API failures", async () => {
  for (const key of ["browser_download_url", "size", "digest", "name"]) {
    const bad = release("1.0.0");
    bad.assets[0][key] = "invalid";
    await assert.rejects(latest(mock(bad)));
  }
  await assert.rejects(latest(async () => new Response(null, { status: 403 })));
});
test("月港更新只允许 GitHub 的 HTTPS 请求，检查每一跳", () => {
  let filter;
  configureSession({ webRequest: { onBeforeRequest: (fn) => (filter = fn) } });
  const blocked = (url) => {
    let result;
    filter({ url }, (decision) => (result = decision.cancel));
    return result;
  };
  assert.equal(blocked("https://github.com/azathrix/LunaPort"), false);
  assert.equal(
    blocked("https://api.github.com/repos/azathrix/LunaPort"),
    false,
  );
  assert.equal(
    blocked("https://release-assets.githubusercontent.com/data"),
    false,
  );
  assert.equal(blocked("https://github.com.example.org/evil"), true);
  assert.equal(blocked("http://github.com/"), true);
  assert.equal(blocked("file:///test.exe"), true);
});
test("Electron 下载响应 URL 为空时仍校验内容，断线后严格按区间续传", async (t) => {
  fs.mkdirSync("work", { recursive: true });
  const dir = fs.mkdtempSync(path.resolve("work", "resume-"));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const r = await latest(mock(release("1.0.0")));
  const save = (request) => download(r, dir, request, () => {});
  const partial = async (_, { headers }) => {
    if (!headers.Range) return new Response(body.subarray(0, 4));
    assert.equal(headers.Range, "bytes=4-");
    return new Response(body.subarray(4), {
      status: 206,
      headers: { "Content-Range": "bytes 4-8/9" },
    });
  };
  await assert.rejects(
    save(async () => new Response("incorrect")),
    /SHA-256/,
  );
  await assert.rejects(
    save(async () => new Response(body.subarray(0, 4))),
    /range/,
  );
  await assert.rejects(
    save(async () => ({ ok: true, body: [body], url: "http://github.com/" })),
    /Invalid/,
  );
  assert.deepEqual(fs.readdirSync(dir), []);
  const dest = await save(partial);
  assert.deepEqual(fs.readFileSync(dest), body);
});
test("verify download before publishing, clean partial files and preserve existing files", async (t) => {
  fs.mkdirSync("work", { recursive: true });
  const dir = fs.mkdtempSync(path.resolve("work", "launcher-"));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const r = await latest(mock(release("1.0.0")));
  const request = async (url) => ({
    ok: true,
    url,
    body: new Response(body).body,
  });
  const progress = [];
  const save = (x) => download(x, dir, request, (p) => progress.push(p));
  for (const change of [{ hash: "bad" }, { size: 1 }, { size: 100 }]) {
    await assert.rejects(save({ ...r, ...change }));
    assert.deepEqual(fs.readdirSync(dir), []);
  }
  const dest = await save(r);
  assert.deepEqual(fs.readFileSync(dest), body);
  assert.equal(progress.at(-1), 100);
  fs.writeFileSync(dest, "existing");
  await assert.rejects(save(r), { code: "EEXIST" });
  assert.equal(fs.readFileSync(dest, "utf8"), "existing");
  assert.deepEqual(fs.readdirSync(dir), [r.name]);
});
