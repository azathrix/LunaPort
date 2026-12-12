const fs = require("fs");
module.exports = async (w, app) => {
  fs.mkdirSync("work", { recursive: true });
  const js = (s) => w.webContents.executeJavaScript(s);
  const wait = (ms) => new Promise((r) => setTimeout(r, ms));
  const log = (s) => fs.appendFileSync("work/smoke.log", String(s) + "\n");
  w.webContents.on("console-message", (_, d, m) => log(m || d.message));
  try {
    const offline = process.env.LUNAPORT_BLOCK_ART === "1";
    if (offline) {
      const catalog = require("../games.json");
      const blocked = [
        catalog.find((g) => g.id === "hi3").visual.icon,
        catalog.find((g) => g.id === "silver").visual.art,
      ];
      w.webContents.session.webRequest.onBeforeRequest(
        { urls: ["https://*/*"] },
        (req, cb) => cb({ cancel: blocked.includes(req.url) }),
      );
    }
    await new Promise((r) => w.webContents.once("did-finish-load", r));
    for (let i = 0; i < 100; i++) {
      if (await js("!!document.querySelector('main .add')")) break;
      await wait(150);
    }
    await wait(3000);
    log(await js("typeof window.luna"));
    log(await js("document.body.innerHTML.slice(0,300)"));
    log(
      await js('window.luna.call("load").then(x=>x.rows.length).catch(String)'),
    );
    for (const [name, selector] of [
      ["home", ""],
      ["library", "nav button:nth-child(2)"],
      ["update", "nav button:nth-child(3)"],
      ["return-home", "nav button:first-child"],
      ["add", ".add"],
    ]) {
      if (selector)
        await js('document.querySelector("' + selector + '").click()');
      await js(
        "document.getAnimations().forEach(a=>{if(a.effect.getTiming().iterations!==Infinity)a.finish()})",
      );
      await wait(800);
      await w.webContents.capturePage();
      await wait(200);
      log(await js("document.body.innerText.slice(0,350)"));
      fs.writeFileSync(
        "work/" + name + ".png",
        (await w.webContents.capturePage()).resize({ width: 800 }).toPNG(),
      );
    }
    const initial = await js("window.luna.call('load')");
    if (process.env.LUNAPORT_EMPTY === "1" && initial.rows.length)
      throw Error("expected empty library");
    const displayed = await js(
      "Array.from(document.querySelectorAll('[data-choice]'),x=>x.dataset.choice)",
    );
    log("available " + displayed.join(","));
    if (offline && (displayed.includes("hi3") || displayed.includes("silver")))
      throw Error("missing icon or background allowed");
    if (offline && !displayed.includes("pgr"))
      throw Error("unrelated game hidden");
    log(
      await js(
        "Array.from(document.querySelectorAll('.rail img'),x=>x.alt).join(',')",
      ),
    );
    if (
      !(await js(
        "Array.from(document.querySelectorAll('.rail button,[data-choice]')).every(x=>Array.from(x.querySelectorAll('img')).every(i=>i.naturalWidth>0)&&x.querySelector('img'))",
      ))
    )
      throw Error("Missing game icon");
    if (displayed.length) {
      const target = initial.available.find((x) => x.id === displayed.at(-1));
      const id = target.id;
      await js(
        "document.querySelector('.picker input').value=" +
          JSON.stringify(target.name) +
          ";document.querySelector('.picker input').dispatchEvent(new Event('input'))",
      );
      if ((await js("document.querySelectorAll('[data-choice]').length")) !== 1)
        throw Error("catalog search failed");
      await js("document.querySelector('[data-choice]').click()");
      await wait(800);
      const selected = await js("window.luna.call('load')");
      if (
        selected.last !== id ||
        selected.rows.length !== initial.rows.length + 1 ||
        selected.available.some((x) => x.id === id)
      )
        throw Error("catalog selection failed");
      await js("window.luna.call('remove',{id:'" + id + "'})");
      const scanned = await js("window.luna.call('scan')");
      if (scanned.rows.some((x) => x.id === id))
        throw Error("removed game returned");
      await js("document.querySelector('.add').click()");
      await wait(150);
    }
    await js("document.querySelector('.picker .custom').click()");
    await js(
      "document.querySelector('form input').value='Smoke';document.querySelector('form input').dispatchEvent(new Event('input'));document.querySelector('form input[type=url]').value='https://example.invalid/manifest.json';document.querySelector('form input[type=url]').dispatchEvent(new Event('input'))",
    );
    await js("document.querySelector('form').requestSubmit()");
    await wait(500);
    const id = await js(
      "window.luna.call('load').then(x=>x.rows.find(g=>g.name==='Smoke')?.id)",
    );
    if (!id) throw Error("save failed");
    if (
      await js(
        "Array.from(document.querySelectorAll('.rail button')).some(x=>x.title==='Smoke')",
      )
    )
      throw Error("incomplete game displayed");
    await js("window.luna.call('remove',{id:'" + id + "'})");
    if (initial.rows.length) {
      const detected = initial.rows[0].id;
      await js("window.luna.call('remove',{id:'" + detected + "'})");
      const refreshed = await js("window.luna.call('scan')");
      if (refreshed.rows.some((x) => x.id === detected))
        throw Error("scan restored a hidden installation");
      const restored = await js(
        "window.luna.call('add',{id:'" + detected + "'})",
      );
      if (restored.rows.filter((x) => x.id === detected).length !== 1)
        throw Error("restore failed");
    }
    log("OK");
  } catch (e) {
    log(e.stack);
    app.exit(1);
    return;
  }
  app.quit();
};
