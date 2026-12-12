const fs = require("fs");
module.exports = async (w, app) => {
  fs.mkdirSync("work", { recursive: true });
  const js = (s) => w.webContents.executeJavaScript(s);
  const wait = (ms) => new Promise((r) => setTimeout(r, ms));
  const log = (s) => fs.appendFileSync("work/smoke.log", String(s) + "\n");
  w.webContents.on("console-message", (_, d, m) => log(m || d.message));
  try {
    await new Promise((r) => w.webContents.once("did-finish-load", r));
    for (let i = 0; i < 100; i++) {
      if (await js("!!document.querySelector('h1')")) break;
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
      ["azur", ".rail button:nth-child(8)"],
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
    await js(
      "document.querySelector('form input').value='Smoke';document.querySelector('form input').dispatchEvent(new Event('input'));document.querySelector('form input[type=url]').value='https://example.invalid/manifest.json';document.querySelector('form input[type=url]').dispatchEvent(new Event('input'))",
    );
    await js("document.querySelector('form').requestSubmit()");
    await wait(500);
    const id = await js(
      "window.luna.call('load').then(x=>x.rows.find(g=>g.name==='Smoke')?.id)",
    );
    if (!id) throw Error("save failed");
    await js("window.luna.call('remove',{id:'" + id + "'})");
    log("OK");
  } catch (e) {
    log(e.stack);
    app.exit(1);
    return;
  }
  app.quit();
};
