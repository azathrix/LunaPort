const fs = require("node:fs/promises");
const path = require("node:path");
const { createHash, randomUUID } = require("node:crypto");
const { pipeline } = require("node:stream/promises");
const { createWriteStream } = require("node:fs");

async function download(release, directory, request, progress) {
  const { name, url, size, hash } = release;
  const target = path.join(directory, name);
  const tmp = target + "." + randomUUID() + ".part";
  const response = await request(url, { signal: AbortSignal.timeout(600000) });
  if (!response.ok) throw Error("GitHub HTTP " + response.status);
  if (!response.body || !response.url.startsWith("https://"))
    throw Error("Download failed");
  let bytes = 0,
    last = -1;
  const digest = createHash("sha256");
  try {
    await pipeline(
      response.body,
      async function* (chunks) {
        for await (const chunk of chunks) {
          bytes += chunk.length;
          if (bytes > size) throw Error("Size mismatch");
          digest.update(chunk);
          const percent = Math.floor((bytes * 100) / size);
          if (percent !== last) progress((last = percent));
          yield chunk;
        }
      },
      createWriteStream(tmp, { flags: "wx" }),
    );
    if (bytes !== size || digest.digest("hex") !== hash)
      throw Error("SHA-256 mismatch");
    // Publish only a verified file and never overwrite another download.
    await fs.link(tmp, target);
    return target;
  } finally {
    await fs.rm(tmp, { force: true });
  }
}
module.exports = { download };
