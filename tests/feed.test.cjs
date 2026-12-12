const test = require("node:test");
const assert = require("node:assert/strict");
const { games } = require("../core/catalog.cjs");
const { feed, postAllowed } = require("../core/feed.cjs");
const game = (id) => games.find((x) => x.id === id);

test("外服独立图标均可通过页面图片策略", () => {
  const html = require("node:fs").readFileSync("index.html", "utf8");
  for (const g of games.filter((x) => x.region === "global")) {
    assert.notEqual(g.visual.icon, game(g.id.slice(0, -7)).visual.icon);
    for (const src of Object.values(g.visual)) {
      const url = new URL(src);
      assert.equal(url.protocol, "https:");
      assert.ok(html.includes(url.origin), g.id);
    }
  }
});

test("鸣潮按区服读取官网封面和公告，按时间排序并去重", async () => {
  for (const [id, lang, locale] of [
    ["wuwa", "en", "zh"],
    ["wuwa-global", "zh", "zh-tw"],
    ["wuwa-global", "en", "en"],
  ]) {
    const g = game(id);
    const result = await feed(g, lang, async (src) => {
      assert.ok(src.endsWith("/" + locale + "/MainMenu.json"));
      const origin = new URL(src).origin;
      assert.equal(origin.includes("hw-media"), g.region === "global");
      return Response.json({
        pcTopPicture: { coverImage: origin + "/cover.jpg" },
        article: [1, 2, 2, 3].map((articleId) => ({
          articleId,
          articleTitle: "公告" + articleId,
          startTime: "2026-12-0" + articleId + " 20:00:00",
        })),
      });
    });
    assert.ok(result.art.endsWith("/cover.jpg"));
    assert.deepEqual(
      result.posts.map((x) => x.date),
      ["12/03", "12/02", "12/01"],
    );
    assert.ok(result.posts.every((x) => postAllowed(g, x.link)));
    assert.ok(!postAllowed(g, "https://mc.kurogames.com/other"));
  }
});

test("HoYoPlay 外服公告匹配指定渠道，过滤错误链接", async () => {
  const g = game("hi3-global");
  const result = await feed(g, "zh", async (url) => {
    assert.equal(new URL(url).hostname, "sg-hyp-api.hoyoverse.com");
    if (url.includes("/getGames?"))
      return Response.json({
        retcode: 0,
        data: {
          games: [
            { biz: g.biz, id: "other" },
            { biz: g.biz, id: g.branchId },
          ],
        },
      });
    assert.equal(new URL(url).searchParams.get("game_id"), g.branchId);
    return Response.json({
      retcode: 0,
      data: {
        content: {
          posts: [
            { title: "A", link: "https://hoyo.link/example" },
            { title: "B", link: "https://www.hoyolab.com/article/1" },
            { title: "C", link: "https://hoyo.link.example.com/1" },
          ],
        },
      },
    });
  });
  assert.deepEqual(
    result.posts.map((p) => p.title),
    ["A", "B"],
  );
  assert.ok(!postAllowed(g, "https://name@hoyo.link/1"));
  assert.ok(!postAllowed(game("hi3"), "https://hoyo.link/1"));
  assert.ok(!postAllowed(g, "http://hoyo.link/1"));
});
