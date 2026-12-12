type Candidate = {
  onlineIcon?: string;
  icon?: string;
  picture?: string;
  bg?: string;
  art?: string;
  visual?: {
    icon: string;
    art: string;
    backupIcon?: string;
    backupArt?: string;
  };
};
type Kind = "icon" | "background" | "video";
const checks = new Map<string, Promise<boolean>>();
export function resetArt() {
  checks.clear();
}

// 加载成功不代表是可用的游戏图。例如某些厂商返回的是细长的活动按钮。
function verify(src: string, kind: Kind) {
  const key = kind + ":" + src;
  const cached = checks.get(key);
  if (cached) return cached;
  const check = new Promise<boolean>((resolve) => {
    const video = kind === "video";
    const el = video ? document.createElement("video") : new Image();
    const timer = window.setTimeout(() => {
      el.removeAttribute("src");
      resolve(false);
    }, 8000);
    const finish = (ok: boolean) => {
      clearTimeout(timer);
      resolve(ok);
    };
    el.onerror = () => finish(false);
    if (el instanceof HTMLVideoElement) {
      el.muted = true;
      el.onloadeddata = () => finish(el.videoWidth > 0 && el.videoHeight > 0);
      el.src = src;
    } else {
      el.src = src;
      el.decode().then(
        () => {
          const w = el.naturalWidth,
            h = el.naturalHeight;
          const ratio = w / h;
          finish(
            kind === "icon"
              ? w >= 32 && h >= 32 && ratio >= 0.85 && ratio <= 1.18
              : src.startsWith("https:")
                ? w >= 800 && h >= 420 && ratio >= 1.3 && ratio <= 2.5
                : w > 0 && h > 0,
          );
        },
        () => finish(false),
      );
    }
  });
  checks.set(key, check);
  return check;
}
async function first(options: (string | undefined)[], kind: Kind) {
  for (const src of new Set(options))
    if (src && (await verify(src, kind))) return src;
}
export async function resolveArt(x: Candidate, online: boolean) {
  const video = !!x.picture && /\.(mp4|webm)$/i.test(x.bg || "");
  const [icon, picture] = await Promise.all([
    // Windows also returns a valid, square image for EXEs without an icon.
    first(
      online && x.visual
        ? [x.onlineIcon, x.visual.icon, x.visual.backupIcon]
        : [x.icon],
      "icon",
    ),
    video
      ? first([x.picture], "video")
      : first(
          [
            x.picture,
            ...(online ? [x.art, x.visual?.art, x.visual?.backupArt] : []),
          ],
          "background",
        ),
  ]);
  if (icon && picture) return { icon, picture, video };
}
