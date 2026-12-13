import { compare, latest, repo } from "./releases.mjs";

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
  const bundled = download.href.match(/\/download\/v([^/]+)\//)?.[1];
  if (
    release &&
    !release.rc &&
    (!bundled || compare(release.version, bundled) >= 0)
  ) {
    download.href = release.url;
    document.querySelector("#notes").href =
      repo + "/releases/tag/v" + release.version;
    status.textContent =
      "v" +
      release.version +
      " 正式版 · x64 便携版 · " +
      (release.size / 1048576).toFixed(1) +
      " MiB";
  }
} catch {
  // Keep the published stable download and its matching notes on API limits.
}
