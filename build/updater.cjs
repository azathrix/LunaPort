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
      ...(name === "Icon" ? ["/r:System.Drawing.dll"] : []),
      ...references.map(
        (ref) => "/r:" + path.join(path.dirname(compiler), "WPF", ref + ".dll"),
      ),
      "/out:" + path.join(directory, "LunaPort" + name + ".exe"),
      path.join(__dirname, name + ".cs"),
      ...(name === "LaunchAssist"
        ? [path.join(__dirname, "EndfieldButton.cs")]
        : []),
    ],
    { windowsHide: true, stdio: "inherit" },
  );
}
function launchAssist(directory) {
  compile(directory, "LaunchAssist", [
    "UIAutomationClient",
    "UIAutomationTypes",
    "WindowsBase",
  ]);
}
module.exports = { compile, launchAssist };
