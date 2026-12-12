import { latest, repo } from "./releases.mjs";
const status = document.querySelector("#status"),
  download = document.querySelector("#download");
try {
  const release = await latest(fetch);
  if (release) {
    download.href = release.url;
    download.textContent = "↓　下载 Windows 版";
    document.querySelector("#notes").href =
      repo + "/releases/tag/v" + release.version;
    status.textContent =
      "v" +
      release.version +
      (release.rc ? " 预览版" : " 正式版") +
      "　·　x64 便携版　·　" +
      (release.size / 1048576).toFixed(1) +
      " MiB";
  } else status.textContent = "Windows x64　·　首个版本准备中";
} catch {
  download.textContent = "前往 GitHub 下载 ↗";
  status.textContent = "无法获取版本，请在 GitHub 查看可用文件";
}
