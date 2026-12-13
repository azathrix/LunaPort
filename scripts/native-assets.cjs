// Only data is shared with the 1.0 reference implementation. No JS runtime is shipped.
const path = require("node:path");
const fs = require("node:fs");
const { games } = require("../core/catalog.cjs");
const { entrypoints } = require("../core/direct.cjs");
const { resourceIndex } = require("../core/kuro.cjs");
const { compile, launchAssist } = require("../build/updater.cjs");
const out = process.argv[2];
for (const game of games) {
  game.entry = entrypoints[game.id];
  if (["wuwa", "wuwa-global"].includes(game.id))
    game.indexUrl = resourceIndex(game.id);
}
fs.writeFileSync(path.join(out, "games.json"), JSON.stringify(games));
launchAssist(out);
compile(out, "Updater");
compile(out, "Icon");
