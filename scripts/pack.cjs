const fs = require("node:fs");
const path = require("node:path");
const { version } = require("../package.json");
const manifest = fs.readFileSync("src-tauri/Cargo.toml", "utf8");
if (manifest.match(/^version\s*=\s*"([^"]+)"/m)?.[1] !== version)
  throw Error("package.json and Cargo.toml must have the same version");
const target = process.env.CARGO_TARGET_DIR || "src-tauri/target";
fs.mkdirSync("release", { recursive: true });
const exe = "release/LunaPort-" + version + "-x64.exe";
fs.copyFileSync(path.join(target, "release/LunaPort.exe"), exe);
console.log(exe, fs.statSync(exe).size, "bytes");
