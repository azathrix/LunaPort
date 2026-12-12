const test = require("node:test");
const assert = require("node:assert/strict");
const path = require("node:path");
const fs = require("node:fs");
const { Worker } = require("node:worker_threads");
const { md5 } = require("../core/sophon.cjs");
test(
  "下载线程读取清单后自动续传，不等待界面二次确认",
  { timeout: 10000 },
  async (t) => {
    fs.mkdirSync("work", { recursive: true });
    const home = fs.mkdtempSync(path.resolve("work", "resume-"));
    t.after(() => fs.rmSync(home, { recursive: true, force: true }));
    const cache = path.join(home, "cache"),
      root = path.join(home, "games");
    fs.mkdirSync(cache);
    const body = Buffer.from("official-test");
    fs.writeFileSync(path.join(cache, md5(body)), body.subarray(0, 4));
    const file = {
      path: "StarRail.exe",
      size: body.length,
      md5: md5(body),
      url: "https://fixture.invalid",
    };
    // Replace network I/O only. The production worker still processes the plan,
    // computes required disk space and validates the result.
    const worker = new Worker(
      `
    const {workerData:w}=require("node:worker_threads");
    require(w.sophon).plan=async()=>({version:"1.2.3",files:[w.file]});
    global.fetch=async(url,opts)=>{
      if(opts.headers.Range!=="bytes=4-")throw Error("bad resume range");
      return new Response(w.body.slice(4),{status:206,headers:{"content-range":"bytes 4-12/13"}});
    };
    require(w.directModule);
  `,
      {
        eval: true,
        workerData: {
          direct: true,
          root,
          cache,
          body,
          file,
          game: { id: "rail" },
          sophon: require.resolve("../core/sophon.cjs"),
          directModule: require.resolve("../core/direct.cjs"),
        },
      },
    );
    t.after(() => worker.terminate());
    const events = [];
    worker.on("message", (m) => events.push(m));
    await new Promise((resolve, reject) => {
      worker.once("exit", resolve);
      worker.once("error", reject);
    });
    assert.ok(events[0].meta);
    const last = events.at(-1);
    assert.equal(last.error, undefined);
    assert.equal(last.version, "1.2.3");
    assert.deepEqual(fs.readFileSync(last.exe), body);
    assert.deepEqual(fs.readdirSync(cache), []);
  },
);
