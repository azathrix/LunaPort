const test = require("node:test");
const assert = require("node:assert/strict");
const { createServer } = require("node:http");
const { once } = require("node:events");
const { MessageChannel } = require("node:worker_threads");
const {
  normalize,
  parseAddress,
  systemRoute,
  network,
  workerResolve,
} = require("../core/network.cjs");
const { latest } = require("../site/releases.mjs");
test("四类网络独立，旧配置默认直连，拒绝凭据和非代理地址", () => {
  const config = normalize({
    launcher: { mode: "system" },
    global: { mode: "custom", address: "127.0.0.1:7890" },
  });
  assert.equal(config.cn.mode, "direct");
  assert.equal(config.local.mode, "direct");
  assert.equal(config.launcher.mode, "system");
  assert.equal(config.global.address, "http://127.0.0.1:7890");
  assert.equal(parseAddress("socks5://[::1]:1080"), "socks5://[::1]:1080");
  assert.equal(
    parseAddress("HTTPS://EXAMPLE.ORG:443/"),
    "https://example.org:443",
  );
  for (const address of [
    "http://u:p@localhost:9090",
    "127.0.0.1:99999",
    "file:///tmp",
    "https://example.org:123/test",
    "localhost:0",
    "",
  ])
    assert.throws(() => normalize({ cn: { mode: "custom", address } }));
  assert.throws(() => normalize({ launcher: { mode: "auto" } }));
});
test("系统代理按目标解析，工作线程通过独立端口取回路由", async () => {
  assert.equal(systemRoute("DIRECT"), "");
  assert.equal(
    systemRoute("PROXY 127.0.0.1:1234; DIRECT"),
    "http://127.0.0.1:1234",
  );
  assert.equal(systemRoute("SOCKS5 localhost:1080"), "socks5://localhost:1080");
  assert.throws(() => systemRoute("SOCKS4 localhost:1080"));
  const { port1, port2 } = new MessageChannel();
  port1.once("message", ({ resolve, port }) => {
    assert.equal(resolve, "https://example.org");
    port.postMessage("DIRECT");
    port.close();
  });
  assert.equal(await workerResolve(port2, "https://example.org"), "DIRECT");
  port1.close();
  port2.close();
});
test("拒绝连接时不静默绕过自定义代理，系统代理按域名复用", async (t) => {
  const server = createServer();
  const requests = [];
  server.on("connect", (r, socket) => {
    requests.push(r.url);
    socket.end("HTTP/1.1 403 Forbidden\r\nContent-Length: 0\r\n\r\n");
  });
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  t.after(() => server.close());
  const host = "127.0.0.1:" + server.address().port;
  let count = 0;
  const routes = [
    network({ mode: "custom", address: host }),
    network({ mode: "system" }, async () => {
      count++;
      return "PROXY " + host;
    }),
  ];
  for (const route of routes) {
    for (const tail of ["index", "file"])
      await assert.rejects(
        route.request("https://fixture.invalid/" + tail, {
          signal: AbortSignal.timeout(4000),
        }),
        /代理请求失败/,
      );
    await route.close();
  }
  assert.equal(count, 1);
  assert.deepEqual(requests, Array(4).fill("fixture.invalid:443"));
});
test("GitHub 限流、权限和服务异常分别提示", async () => {
  await assert.rejects(
    latest(
      async () =>
        new Response(null, {
          status: 403,
          headers: {
            "x-ratelimit-remaining": "0",
            "x-ratelimit-reset": "1797000000",
          },
        }),
    ),
    /rate limit 1797000000/,
  );
  await assert.rejects(
    latest(async () => new Response(null, { status: 429 })),
    /rate limit/,
  );
  for (const status of [403, 502])
    await assert.rejects(
      latest(async () => new Response(null, { status })),
      new RegExp("HTTP " + status),
    );
});
