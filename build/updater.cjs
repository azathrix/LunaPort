const path = require("node:path");
const { execFileSync } = require("node:child_process");

function compile(directory, name, references = []) {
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
      "/codepage:65001",
      ...references.map(
        (ref) => "/r:" + path.join(path.dirname(compiler), "WPF", ref + ".dll"),
      ),
      "/out:" + path.join(directory, "LunaPort" + name + ".exe"),
      path.join(__dirname, name + ".cs"),
    ],
    { windowsHide: true, stdio: "inherit" },
  );
}
function nteAssist(directory) {
  compile(directory, "NteAssist", [
    "UIAutomationClient",
    "UIAutomationTypes",
    "WindowsBase",
  ]);
}
module.exports = ({ appOutDir, electronPlatformName }) => {
  if (electronPlatformName !== "win32") return;
  const directory = path.join(appOutDir, "resources");
  compile(directory, "Updater");
  nteAssist(directory);
};
module.exports.nteAssist = nteAssist;
