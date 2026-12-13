import { api } from "./native";

type Candidate = {
  id: string;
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
const catalogImages = new Map<string, Promise<string | undefined>>();
export function resetArt() {
  checks.clear();
  catalogImages.clear();
}

// 加载成功不代表是可用的游戏图。例如某些厂商返回的是细长的活动按钮。
function verify(src: string, kind: Kind, remote = src.startsWith("https:")) {
  const key = kind + ":" + remote + ":" + src;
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
              : remote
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
type Slot = keyof NonNullable<Candidate["visual"]>;
async function catalogImage(id: string, key: Slot, kind: Kind) {
  try {
    for (const refresh of [false, true]) {
      const src = await api.artwork(id, key, refresh);
      if (await verify(src, kind, true)) return src;
    }
  } catch (error) {
    console.warn("游戏素材暂不可用", id, key, String(error));
  }
}
async function first(
  x: Candidate,
  options: (string | undefined)[],
  kind: Kind,
  keys: Slot[] = [],
) {
  for (const src of new Set(options)) {
    if (src && (await verify(src, kind))) return src;
  }
  for (const key of keys) {
    if (!x.visual?.[key]) continue;
    const cacheKey = x.id + ":" + key;
    let pending = catalogImages.get(cacheKey);
    if (!pending) {
      pending = catalogImage(x.id, key, kind);
      catalogImages.set(cacheKey, pending);
    }
    const src = await pending;
    if (src) return src;
    if (catalogImages.get(cacheKey) === pending) catalogImages.delete(cacheKey);
  }
}
export async function resolveArt(x: Candidate, online: boolean) {
  const video = !!x.picture && /\.(mp4|webm)$/i.test(x.bg || "");
  const [icon, picture] = await Promise.all([
    // Windows also returns a valid, square image for EXEs without an icon.
    online && x.visual
      ? first(x, [x.onlineIcon], "icon", ["icon", "backupIcon"])
      : first(x, [x.icon], "icon"),
    video
      ? first(x, [x.picture], "video")
      : first(
          x,
          [x.picture, online ? x.art : undefined],
          "background",
          online ? ["art", "backupArt"] : [],
        ),
  ]);
  if (icon && picture) return { icon, picture, video };
}
