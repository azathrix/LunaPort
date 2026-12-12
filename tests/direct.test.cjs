const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const { md5, parse } = require("../core/sophon.cjs");
const { inspect, stage } = require("../core/direct.cjs");
const signal = new AbortController().signal;
function fixture(t) {
  fs.mkdirSync("work", { recursive: true });
  const dir = fs.mkdtempSync(path.resolve("work", "direct-test-"));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  return dir;
}
const entry = "StarRail.exe";
const body = Buffer.from("entry");
const item = { path: entry, size: body.length, md5: md5(body) };
const plan = { files: [item], version: "4.7.0" };
test("独立资源计划拒绝错误区服入口、重复路径、越界、降级", () => {
  assert.throws(() => inspect("genshin", plan));
  assert.throws(() => inspect("rail", plan, "4.8.0"));
  for (const name of ["../outside", "STARrail.exe", "CON.dll"]) {
    assert.throws(() =>
      inspect("rail", { ...plan, files: [item, { ...item, path: name }] }),
    );
  }
  assert.equal(inspect("rail", plan, "4.6.0").total, body.length);
});
test("Sophon 目录读取，拒绝损坏数据", () => {
  const field = (n, b) =>
    Buffer.concat([Buffer.from([n * 8 + 2, b.length]), Buffer.from(b)]);
  const chunk = Buffer.concat([
    field(1, "abcdef"),
    field(2, item.md5),
    Buffer.from([32, 8, 40, 5]),
  ]);
  const data = field(
    1,
    Buffer.concat([
      field(1, entry),
      field(2, chunk),
      Buffer.from([32, 5]),
      field(5, item.md5),
    ]),
  );
  const [f] = parse(data, {});
  assert.equal(f.md5, item.md5);
  assert.equal(f.chunks[0].size, 5);
  assert.throws(() => parse(data.subarray(0, -1), {}));
});
test("增量复用已匹配的数据块，完整校验后才生成独立入口", async (t) => {
  const dir = fixture(t),
    src = path.join(dir, entry);
  fs.writeFileSync(src, "entry-old");
  const p = {
    ...plan,
    files: [{ ...item, chunks: [{ offset: 0, size: 5, md5: item.md5 }] }],
  };
  const root = path.join(dir, "isolated");
  const target = await stage(
    root,
    p,
    inspect("rail", p),
    src,
    signal,
    () => {},
  );
  assert.deepEqual(fs.readFileSync(target), body);
  assert.equal(fs.readFileSync(src, "utf8"), "entry-old");
  const bad = {
    version: "4.8.0",
    files: [{ ...p.files[0], md5: "0".repeat(32) }],
  };
  await assert.rejects(
    stage(root, bad, inspect("rail", bad), src, signal, () => {}),
    /校验失败/,
  );
  assert.deepEqual(fs.readFileSync(target), body);
});
test("停止任务不会修改已有游戏", async (t) => {
  const dir = fixture(t),
    src = path.join(dir, entry);
  fs.writeFileSync(src, body);
  await assert.rejects(
    stage(
      path.join(dir, "isolated"),
      plan,
      inspect("rail", plan),
      src,
      AbortSignal.abort(),
      () => {},
    ),
    { name: "AbortError" },
  );
  assert.deepEqual(fs.readFileSync(src), body);
});
