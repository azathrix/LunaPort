const fs = require("node:fs/promises");
const path = require("node:path");
const { createHash, randomUUID } = require("node:crypto");
const { pipeline } = require("node:stream/promises");
const { createWriteStream } = require("node:fs");

// Electron session.fetch may leave Response.url empty even after a 302.
// Filter every request (including each redirect) in the dedicated session.
function trustedUrl(value) {
  try {
    const u = new URL(value);
    return (
      !u.username &&
      !u.password &&
      [
        "https://api.github.com",
        "https://github.com",
        "https://release-assets.githubusercontent.com",
      ].includes(u.origin)
    );
  } catch {
    return false;
  }
}

function configureSession(ses) {
  ses.webRequest.onBeforeRequest((details, reply) => {
    reply({ cancel: !trustedUrl(details.url) });
  });
}

async function download(release, directory, request, progress) {
  const { name, url, size, hash } = release;
  if (!trustedUrl(url) || path.basename(name) !== name)
    throw Error("Invalid GitHub asset");
  const target = path.join(directory, name);
  const tmp = target + "." + randomUUID() + ".part";
  let bytes = 0,
    last = -1;
  const digest = createHash("sha256");
  async function* chunks() {
    // Only retry interrupted transfers, with an exact range on the original asset.
    for (let attempt = 0; attempt < 3; attempt++) {
      const headers = bytes ? { Range: "bytes=" + bytes + "-" } : {};
      const response = await request(url, {
        headers,
        signal: AbortSignal.timeout(1800000),
      });
      if (!response.ok) throw Error("GitHub HTTP " + response.status);
      if (!response.body || (response.url && !trustedUrl(response.url)))
        throw Error("Invalid GitHub asset");
      if (
        bytes &&
        (response.status !== 206 ||
          response.headers.get("content-range") !==
            "bytes " + bytes + "-" + (size - 1) + "/" + size)
      )
        throw Error("Invalid download range");
      const start = bytes;
      try {
        for await (const chunk of response.body) {
          bytes += chunk.length;
          if (bytes > size) throw Error("Size mismatch");
          digest.update(chunk);
          const percent = Math.floor((bytes * 100) / size);
          if (percent !== last) progress((last = percent));
          yield chunk;
        }
      } catch (error) {
        if (bytes === start || bytes >= size || attempt === 2) throw error;
        continue;
      }
      if (bytes === size || bytes === start) break;
    }
  }
  try {
    await pipeline(chunks(), createWriteStream(tmp, { flags: "wx" }));
    if (bytes !== size || digest.digest("hex") !== hash)
      throw Error("SHA-256 mismatch");
    // Publish only a verified file and never overwrite another download.
    await fs.link(tmp, target);
    return target;
  } finally {
    await fs.rm(tmp, { force: true });
  }
}
module.exports = { download, configureSession };
