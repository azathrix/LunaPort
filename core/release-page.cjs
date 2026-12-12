const {
  repo,
  latest,
  selectRelease,
  assetName,
  checkedAsset,
} = require("../site/releases.mjs");

const releases = repo + "/releases";
const prefix = new URL(releases).pathname;

// GitHub may put rc.10 below rc.9. Only inspect release headers, never links
// in user-authored notes, and let the same selector as the API compare tags.
function headers(html) {
  const rows = [];
  for (const section of html.matchAll(
    /<section\b[^>]*\sid="release-(v[^"]+)"[^>]*>([\s\S]*?)<\/section>/gi,
  )) {
    const [, tag, body] = section;
    const header = body.split(
      /<relative-time\b|data-test-selector="body-content"/,
      1,
    )[0];
    if (!header.includes('href="' + prefix + "/tag/" + tag + '"'))
      throw Error("Invalid release page");
    rows.push({
      tag_name: tag,
      prerelease: />\s*Pre-release\s*<\/span>/i.test(header),
      draft: />\s*Draft\s*<\/span>/i.test(header),
    });
  }
  if (!rows.length) throw Error("Invalid release page");
  return rows;
}

function assetDigest(html, href) {
  const matches = [];
  for (const [item] of html.matchAll(/<li\b[^>]*>[\s\S]*?<\/li>/gi)) {
    if (!item.includes('href="' + href + '"')) continue;
    const digest = item.match(/>\s*(sha256:[a-f0-9]{64})\s*<\/span>/);
    if (digest) matches.push(digest[1]);
  }
  if (matches.length !== 1) throw Error("Invalid GitHub asset");
  return matches[0];
}

async function fromPage(request, current) {
  const signal = AbortSignal.timeout(20000);
  async function page(url) {
    const res = await request(url, {
      signal,
      redirect: "error",
      headers: { "Accept-Language": "en-US", Accept: "text/html" },
    });
    if (!res.ok) throw Error("GitHub HTTP " + res.status);
    return res.text();
  }
  const rows = [];
  for (let n = 1; n <= 10; n++) {
    const html = await page(releases + (n === 1 ? "" : "?page=" + n));
    rows.push(...headers(html));
    if (
      !html.includes('href="' + prefix + "?page=" + (n + 1) + '"') &&
      !html.includes('rel="next"')
    )
      break;
  }
  const candidate = selectRelease(rows, current);
  if (!candidate) return null;
  const { version } = candidate;
  const name = assetName(version);
  const href = prefix + "/download/v" + version + "/" + name;
  const digest = assetDigest(
    await page(releases + "/expanded_assets/v" + version),
    href,
  );
  // The displayed size is rounded. HEAD follows the same restricted redirects
  // as the updater, with no need to download the installer during a check.
  const url = new URL(href, repo).href;
  const head = await request(url, { signal, method: "HEAD" });
  if (head.status !== 200) throw Error("GitHub HTTP " + head.status);
  return checkedAsset(version, {
    name,
    browser_download_url: url,
    digest,
    size: Number(head.headers.get("content-length")),
  });
}

async function checkLauncher(request, current) {
  try {
    return await fromPage(request, current);
  } catch {
    // The API independently verifies the asset if GitHub changes its layout.
    return latest(request, current);
  }
}

module.exports = { checkLauncher, fromPage };
