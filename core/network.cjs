const { MessageChannel } = require("node:worker_threads");

const scopes = ["launcher", "cn", "global", "local"];
function parseAddress(raw) {
  if (typeof raw !== "string" || raw.length > 300) throw Error("无效代理地址");
  const text = raw.trim();
  const match =
    /^(?:(https?|socks5):\/\/)?(\[[\da-f:]+\]|[a-z\d.-]+):(\d{1,5})\/?$/i.exec(
      text,
    );
  if (!match || Number(match[3]) < 1 || Number(match[3]) > 65535)
    throw Error(
      "请填写代理主机和端口，例如 http://127.0.0.1:7890，不支持账号密码",
    );
  const scheme = (match[1] || "http").toLowerCase();
  const url = new URL(scheme + "://" + match[2] + ":" + match[3]);
  return scheme + "://" + url.hostname.toLowerCase() + ":" + Number(match[3]);
}
function normalize(value = {}) {
  return Object.fromEntries(
    scopes.map((key) => {
      const { mode = "direct", address = "" } = value[key] || {};
      if (!["direct", "system", "custom"].includes(mode))
        throw Error("不支持的网络模式");
      return [
        key,
        {
          mode,
          address: mode === "custom" ? parseAddress(address) : "",
        },
      ];
    }),
  );
}
function systemRoute(rules) {
  const rule = rules.split(";")[0].trim();
  if (rule === "DIRECT") return "";
  const [type, host] = rule.split(/\s+/);
  const protocol = { PROXY: "http", HTTPS: "https", SOCKS5: "socks5" }[type];
  if (!protocol || !host)
    throw Error("系统代理协议不可用，请设置 HTTP 或 SOCKS5 代理");
  return parseAddress(protocol + "://" + host);
}
function network(config, resolve) {
  const routes = new Map(),
    agents = new Map();
  const request = async (url, options = {}) => {
    const origin = new URL(url).origin;
    let proxy = "";
    if (config.mode === "system") {
      if (!routes.has(origin))
        routes.set(origin, resolve(String(url)).then(systemRoute));
      proxy = await routes.get(origin);
    } else if (config.mode === "custom") proxy = parseAddress(config.address);

    if (!agents.has(proxy)) {
      const { Agent, ProxyAgent } = require("undici");
      agents.set(proxy, proxy ? new ProxyAgent(proxy) : new Agent());
    }
    try {
      return await fetch(url, { ...options, dispatcher: agents.get(proxy) });
    } catch (err) {
      if (options.signal?.aborted) throw err;
      throw Error(
        (proxy ? "代理请求失败 " : "直连请求失败 ") +
          (err.cause?.code || err.name),
      );
    }
  };
  return {
    request,
    close: () =>
      Promise.all([...agents.values()].map((agent) => agent.close())),
  };
}
function workerResolve(parent, url) {
  return new Promise((resolve, reject) => {
    const { port1, port2 } = new MessageChannel();
    const timer = setTimeout(() => {
      port1.close();
      reject(Error("系统代理解析超时"));
    }, 10000);
    port1.once("message", (rules) => {
      clearTimeout(timer);
      port1.close();
      if (rules) resolve(rules);
      else reject(Error("系统代理解析失败"));
    });
    parent.postMessage({ resolve: url, port: port2 }, [port2]);
  });
}
module.exports = {
  normalize,
  parseAddress,
  systemRoute,
  network,
  workerResolve,
};
