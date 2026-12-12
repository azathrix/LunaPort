const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const { managedRoot, validateRemoval, detach } = require("../core/manage.cjs");

function setup(t, custom = false) {
  fs.mkdirSync("work", { recursive: true });
  const base = fs.realpathSync.native(
    fs.mkdtempSync(path.resolve("work", "removal-")),
  );
  t.after(() => fs.rmSync(base, { recursive: true, force: true }));
  const home = path.join(base, "profile");
  const id = custom ? "local-a1b2" : "genshin-global";
  const root = custom
    ? path.join(home, "packages", id)
    : path.join(base, "LunaPort-" + id);
  const version = custom ? "a".repeat(64) : "1.2.0-" + "b".repeat(16);
  const exe = path.join(root, version, "Game.exe");
  fs.mkdirSync(path.dirname(exe), { recursive: true });
  fs.writeFileSync(exe, "test");
  const originalExe = path.join(base, "Original.exe");
  fs.writeFileSync(originalExe, "original");
  const g = {
    id,
    local: "1.2.0",
    exe,
    ...(custom
      ? { custom, source: "https://example.org/files.json" }
      : { direct: true, directRoot: root, originalExe }),
  };
  return { home, g, root, originalExe };
}
test("独立卸载限定专用目录，保留原程序及自定义设置", (t) => {
  const { home, g, root, originalExe } = setup(t);
  fs.mkdirSync(path.join(root, ".parts"));
  assert.equal(validateRemoval(home, g, []), root);
  assert.equal(managedRoot(home, { ...g, exe: originalExe }), undefined);
  assert.equal(managedRoot(home, { ...g, id: "genshin" }), undefined);
  assert.equal(
    managedRoot(home, { ...g, directRoot: path.dirname(root) }),
    undefined,
  );
  assert.equal(managedRoot(home, { ...g, local: "2.0" }), undefined);
  const next = detach({ ...g, bg: "art.png" });
  assert.equal(next.exe, originalExe);
  assert.equal(next.bg, "art.png");
  assert.equal(next.directRoot, undefined);
  assert.equal(next.local, undefined);
});
test("托管清单卸载不接管外部目录，保留重新下载所需的清单", (t) => {
  const { home, g, root, originalExe } = setup(t, true);
  assert.equal(validateRemoval(home, g, []), root);
  assert.equal(managedRoot(home, { ...g, exe: originalExe }), undefined);
  assert.equal(managedRoot(home, { ...g, source: undefined }), undefined);
  assert.equal(detach(g).source, g.source);
  assert.equal(detach(g).exe, undefined);
});
test("共用路径、额外文件、目录链接阻止卸载", (t) => {
  const { home, g, root } = setup(t);
  assert.throws(() => validateRemoval(home, g, [g.exe]));
  assert.throws(() => validateRemoval(home, { ...g, originalExe: g.exe }, []));
  fs.writeFileSync(path.join(root, "notes.txt"), "keep");
  assert.throws(() => validateRemoval(home, g, []));
  fs.unlinkSync(path.join(root, "notes.txt"));
  fs.mkdirSync(home);
  fs.symlinkSync(home, path.join(root, ".parts"), "junction");
  assert.throws(() => validateRemoval(home, g, []));
  assert.ok(fs.existsSync(g.exe));
});
