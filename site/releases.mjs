export const repo = "https://github.com/azathrix/LunaPort";
const api = "https://api.github.com/repos/azathrix/LunaPort/releases";
function parts(v) {
  const m =
    /^(0|[1-9]\d{0,8})\.(0|[1-9]\d{0,8})\.(0|[1-9]\d{0,8})(?:-rc\.(0|[1-9]\d{0,8}))?$/.exec(
      v,
    );
  if (!m) throw Error("Invalid version");
  return m.slice(1).map((x) => (x === undefined ? Infinity : Number(x)));
}
export function compare(a, b) {
  const x = parts(a),
    y = parts(b);
  for (let i = 0; i < x.length; i++) if (x[i] !== y[i]) return x[i] - y[i];
  return 0;
}
export async function latest(request, current = "") {
  const signal = AbortSignal.timeout(15000);
  const res = await request(api + "?per_page=100", { signal });
  if (
    res.status === 429 ||
    (res.status === 403 && res.headers.get("x-ratelimit-remaining") === "0")
  ) {
    const reset = Number(res.headers.get("x-ratelimit-reset"));
    throw Error("GitHub rate limit" + (reset > 0 ? " " + reset : ""));
  }
  if (!res.ok) throw Error("GitHub HTTP " + res.status);
  const list = await res.json();
  const candidate = selectRelease(list, current);
  if (!candidate) return null;
  const { version, assets } = candidate;
  const asset = assets?.find(
    (x) => x.name === assetName(version) && x.state === "uploaded",
  );
  return checkedAsset(version, asset);
}
export function selectRelease(list, current) {
  const preview = current.includes("-rc.");
  if (!Array.isArray(list)) throw Error("Invalid response");
  const choices = [];
  for (const r of list) {
    if (r.draft || !r.tag_name?.startsWith("v")) continue;
    const version = r.tag_name.slice(1);
    try {
      parts(version);
    } catch {
      continue;
    }
    const rc = version.includes("-rc.");
    if (rc !== r.prerelease || (current && !preview && rc)) continue;
    choices.push({ version, rc, assets: r.assets });
  }
  choices.sort((a, b) =>
    !current && a.rc !== b.rc ? (a.rc ? 1 : -1) : compare(b.version, a.version),
  );
  const candidate = choices[0];
  if (!candidate || (current && compare(candidate.version, current) <= 0))
    return null;
  return candidate;
}
export function assetName(version) {
  parts(version);
  return "LunaPort-" + version + "-x64.exe";
}
export function checkedAsset(version, asset) {
  const name = assetName(version);
  const url = repo + "/releases/download/v" + version + "/" + name;
  if (
    !asset ||
    asset.name !== name ||
    asset.browser_download_url !== url ||
    !/^sha256:[a-f0-9]{64}$/.test(asset.digest) ||
    !Number.isSafeInteger(asset.size) ||
    asset.size <= 0 ||
    asset.size > 512 * 1024 * 1024
  )
    throw Error("Invalid GitHub asset");
  return {
    version,
    rc: version.includes("-rc."),
    name,
    url,
    size: asset.size,
    hash: asset.digest.slice(7),
  };
}
