const path = require("node:path");
const { execFileSync } = require("node:child_process");

// Build the windowless helper only when packaging the Windows client.
module.exports = ({ appOutDir, electronPlatformName }) => {
  if (electronPlatformName !== "win32") return;
  const compiler = path.join(
    process.env.SystemRoot,
    "Microsoft.NET/Framework64/v4.0.30319/csc.exe",
  );
  execFileSync(
    compiler,
    [
      "/nologo",
      "/target:winexe",
      "/optimize+",
      "/out:" + path.join(appOutDir, "resources", "LunaPortUpdater.exe"),
      path.join(__dirname, "Updater.cs"),
    ],
    { windowsHide: true, stdio: "inherit" },
  );
};
