const fs = require("node:fs");
const path = require("node:path");
const { createHash } = require("node:crypto");
const { compile } = require("./updater.cjs");

// Inventory the final files, after Windows resources and signatures are applied.
module.exports = async ({ appOutDir, outDir, electronPlatformName }) => {
  if (electronPlatformName !== "win32") return;
  const lines = [];
  for (const name of fs.readdirSync(appOutDir, { recursive: true }).sort()) {
    const file = path.join(appOutDir, name);
    if (!fs.statSync(file).isFile()) continue;
    const hash = createHash("sha256");
    for await (const bytes of fs.createReadStream(file)) hash.update(bytes);
    lines.push(hash.digest("hex") + " " + name);
  }
  fs.writeFileSync(path.join(outDir, "runtime.sha256"), lines.join("\n"));
  compile(outDir, "Cache");
};
