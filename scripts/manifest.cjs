const fs = require("node:fs");
const path = require("node:path");
const { createHash } = require("node:crypto");
const { validate } = require("../core/update.cjs");
async function generate(root, entry, version) {
  const files = [];
  async function visit(dir) {
    for (const item of fs.readdirSync(dir, { withFileTypes: true })) {
      const full = path.join(dir, item.name);
      const name = path.relative(root, full).split(path.sep).join("/");
      if (item.isSymbolicLink())
        throw Error("不允许目录链接或符号链接 " + name);
      if (item.isDirectory()) {
        await visit(full);
        continue;
      }
      if (!item.isFile() || name === "manifest.json") continue;
      const sha = createHash("sha256");
      for await (const b of fs.createReadStream(full)) sha.update(b);
      files.push({
        path: name,
        url: name.split("/").map(encodeURIComponent).join("/"),
        size: fs.statSync(full).size,
        sha256: sha.digest("hex"),
      });
    }
  }
  await visit(root);
  const data = { version, entry, files };
  validate(data, "https://example.org/manifest.json");
  const content = JSON.stringify(data, null, 2);
  if (Buffer.byteLength(content) > 8 * 1024 * 1024)
    throw Error("清单超过 8 MiB");
  fs.writeFileSync(path.join(root, "manifest.json"), content, { flag: "wx" });
  console.log("已生成清单，共 " + files.length + " 个文件");
}
if (require.main === module) {
  const [root, entry, version] = process.argv.slice(2);
  if (!root || !entry || !version)
    throw Error("node scripts/manifest.cjs <目录> <入口相对路径> <版本号>");
  generate(path.resolve(root), entry, version).catch((e) => {
    console.error(e.message);
    process.exitCode = 1;
  });
}
module.exports = generate;
