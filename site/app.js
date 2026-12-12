import { latest, repo } from "./releases.mjs";

const screen = document.querySelector("#screen");
const views = document.querySelectorAll("#views button");
for (const view of views) {
  view.addEventListener("click", () => {
    for (const button of views)
      button.setAttribute("aria-pressed", String(view === button));
    const src = view.dataset.image + ".jpg";
    screen.src = src;
    screen.alt = view.dataset.alt;
    document.querySelector("#full").href = src;
    if (!matchMedia("(prefers-reduced-motion: reduce)").matches)
      screen.animate([{ opacity: 0.6 }, { opacity: 1 }], { duration: 220 });
  });
}
const status = document.querySelector("#status"),
  download = document.querySelector("#download");
try {
  const release = await latest(fetch);
  if (release) {
    download.href = release.url;
    document.querySelector("#notes").href =
      repo + "/releases/tag/v" + release.version;
    status.textContent =
      "v" +
      release.version +
      (release.rc ? " 预览版" : " 正式版") +
      " · x64 便携版 · " +
      (release.size / 1048576).toFixed(1) +
      " MiB";
  } else status.textContent = "请到 GitHub 查看历史版本";
} catch {
  download.querySelector("span").textContent = "前往 GitHub 下载";
  status.textContent = "暂时无法读取版本 · Windows x64 便携版";
}
