const path = require("node:path");
const fs = require("node:fs");
const { createHash } = require("node:crypto");
const { compare, file } = require("./catalog.cjs");
const endpoint =
  "https://prod-volcdn-gamestarter.kurogame.xyz/launcher/game/10003_oLNgHF1CESo51DGHN2odtp40e3oI1HfZ/G152/official/index.json";
const globalEndpoint =
  "https://prod-alicdn-gamestarter.kurogame.com/launcher/game/50004_P7xcUZnEr1AXIGON25E6KjpOgTlVrg6e/G153/official/index.json";
const resourceIndex = (id) =>
  id === "wuwa-global" ? globalEndpoint : endpoint;
async function current(id, request = fetch) {
  const r = await request(resourceIndex(id), {
    redirect: "error",
    signal: AbortSignal.timeout(12000),
  });
  if (!r.ok) throw Error("HTTP " + r.status);
  const data = await r.json();
  const remote = data.resourcePacks?.common?.version;
  if (!/^\d+\.\d+\.\d+$/.test(remote)) throw Error("资源版本不可用");
  return { remote, pre: data.predownload?.resourcePacks?.common?.version };
}
async function installed(exe) {
  if (!file(exe)) return;
  const root = path.dirname(exe),
    cache = path.join(root, "launcherDownload", "common");
  const name = "Client/Binaries/Win64/Client-Win64-Shipping.exe";
  const p = path.join(root, name);
  if (!fs.existsSync(cache) || !file(p)) return;
  const size = fs.statSync(p).size;
  const candidates = [];
  for (const version of fs
    .readdirSync(cache)
    .filter((v) => /^\d+\.\d+\.\d+$/.test(v))
    .sort(compare)) {
    const index = path.join(cache, version, "OriginResource.json");
    if (!file(index)) continue;
    const row = JSON.parse(fs.readFileSync(index, "utf8")).resource.find(
      (f) => f.dest === name,
    );
    if (row?.size === size) candidates.push({ version, md5: row.md5 });
  }
  if (!candidates.length) return;
  const h = createHash("md5");
  for await (const b of fs.createReadStream(p)) h.update(b);
  const digest = h.digest("hex");
  const matches = candidates.filter((x) => x.md5 === digest);
  if (matches.length === 1) return matches[0].version;
}
module.exports = { current, installed, endpoint, resourceIndex };
