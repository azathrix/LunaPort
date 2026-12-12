const fs = require("node:fs");
const path = require("node:path");

const directVersion = /^\d+(?:\.\d+){1,3}-[a-f0-9]{16}$/;
const packageVersion = /^[a-f0-9]{64}$/;
function contains(parent, file) {
  if (!file) return false;
  const rel = path.relative(parent, file);
  return (
    rel !== ".." && !rel.startsWith(".." + path.sep) && !path.isAbsolute(rel)
  );
}

// Only accept paths created by direct.stage or update.install. Never infer an
// uninstall directory from the parent of a user-selected executable.
function managedRoot(home, g) {
  if (!g.exe || !g.local || !path.isAbsolute(g.exe)) return;
  const direct = !!g.directRoot;
  if (
    direct
      ? !g.direct
      : !(
          g.source &&
          (g.custom
            ? /^local-[a-f0-9-]+$/.test(g.id)
            : g.packageRoot && !g.direct && /^[a-z0-9-]+$/.test(g.id))
        )
  )
    return;
  const legacy = path.join(home, "packages", g.id);
  const root = direct ? g.directRoot : g.packageRoot || legacy;
  if (!direct && root !== legacy && path.basename(root) !== "LunaPort-" + g.id)
    return;
  if (!path.isAbsolute(root) || !contains(root, g.exe)) return;
  const [version, ...entry] = path.relative(root, g.exe).split(path.sep);
  if (!entry.length) return;
  if (direct) {
    if (
      path.basename(root) !== "LunaPort-" + g.id ||
      !directVersion.test(version) ||
      !version.startsWith(g.local + "-")
    )
      return;
  } else if (!packageVersion.test(version)) return;
  return root;
}
function validateRemoval(home, g, protectedPaths) {
  const root = managedRoot(home, g);
  const invalid = () => {
    throw Error("无法安全卸载，请检查目录中是否有其他文件、链接或共用路径");
  };
  if (
    !root ||
    path.relative(root, fs.realpathSync.native(root)) ||
    !fs.statSync(g.exe).isFile() ||
    !contains(root, fs.realpathSync.native(g.exe))
  )
    invalid();
  for (const p of [home, g.originalExe, ...protectedPaths]) {
    if (
      p &&
      (contains(root, p) ||
        (fs.existsSync(p) && contains(root, fs.realpathSync.native(p))))
    )
      invalid();
  }
  for (const item of fs.readdirSync(root, { withFileTypes: true })) {
    if (!item.isDirectory() || item.isSymbolicLink()) invalid();
    if (
      g.directRoot
        ? item.name !== ".parts" && !directVersion.test(item.name)
        : !/^[a-f0-9]{64}(?:\.partial)?$/.test(item.name)
    )
      invalid();
  }
  return root;
}
function detach(binding) {
  const { exe, local, directRoot, packageRoot, originalExe, ...rest } = binding;
  if (originalExe && fs.existsSync(originalExe)) rest.exe = originalExe;
  return rest;
}
module.exports = { managedRoot, validateRemoval, detach };
