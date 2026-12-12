const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const { createHash } = require("node:crypto");
const { repo, latest } = require("../site/releases.mjs");
const { download, configureSession } = require("../core/launcher.cjs");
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
