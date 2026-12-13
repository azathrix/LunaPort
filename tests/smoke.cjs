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
    if (process.env.LUNAPORT_SLOW_ART === "1") {
      const path = require("node:path");
      const assert = require("node:assert/strict");
      assert.equal((await js("window.luna.call('load')")).rows.length, 0);
      await js("window.luna.call('prefs',{art:true,auto:false})");
      const local = {
        name: "Local smoke",
        iconPath: path.resolve("site/avatar.png"),
        bg: path.resolve("site/harbor.jpg"),
        source: "https://example.invalid/manifest.json",
      };
      await js("window.luna.call('save'," + JSON.stringify(local) + ")");
      await js("window.luna.call('add',{id:'silver'})");
      const delayed = require("../games.json").find(
        (x) => x.id === "silver",
      ).visual;
      const requests = new Set();
      const held = [];
      w.webContents.session.webRequest.onBeforeRequest(
        { urls: ["https://*/*"] },
        (req, cb) => {
          requests.add(req.url);
          if ([delayed.art, delayed.icon].includes(req.url)) held.push(cb);
          else cb({ cancel: true });
        },
      );
      const ready = new Promise((r) =>
        w.webContents.once("did-finish-load", r),
      );
      w.webContents.reload();
      await ready;
      for (let i = 0; i < 60; i++) {
        if (
          held.length &&
          (await js("!!document.querySelector('[data-rail]')"))
        )
          break;
        await wait(50);
      }
      assert.deepEqual(requests, new Set([delayed.art, delayed.icon]));
      assert.equal(
        await js("document.querySelector('[data-rail] img').alt"),
        local.name,
      );
      assert.equal(
        await js("!!document.querySelector('[data-rail=silver]')"),
        false,
      );
      await js("document.querySelector('.add').click()");
      await wait(300);
      assert(requests.size > 2);
      for (const cb of held) cb({ cancel: true });
      log("SLOW ART OK");
      app.quit();
      return;
    }
    for (let i = 0; i < 100; i++) {
      if (await js("!!document.querySelector('main .add')")) break;
      await wait(150);
    }
    await wait(3000);
    const expected = "v" + require("../package.json").version;
    if (
      (await js(
        "document.querySelector('.app-version').textContent.trim()",
      )) !== expected ||
      !(await js("document.title.includes(" + JSON.stringify(expected) + ")"))
    )
      throw Error("Incorrect app version");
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
      if (name === "add")
        for (let i = 0; i < 200; i++) {
          if (!(await js("!!document.querySelector('.picker [role=status]')")))
            break;
          await wait(100);
        }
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
    if (process.env.LUNAPORT_UX === "1") {
      const paint = async () => {
        await w.webContents.capturePage();
        await wait(380);
        await w.webContents.capturePage();
      };
      const click = async (selector) => {
        await js(
          "document.querySelector(" + JSON.stringify(selector) + ").click()",
        );
        await paint();
      };
      await click(".add");
      await click(".servers button:last-child");
      await click('[data-choice="genshin-global"]');
      await wait(900);
      const result = await js("window.luna.call('load')");
      const global = result.rows.find((x) => x.id === "genshin-global");
      if (
        !global ||
        global.plays ||
        global.launcher ||
        global.exe ||
        global.site !== "https://genshin.hoyoverse.com/" ||
        global.region !== "global"
      )
        throw Error("region isolation failed");
      const check = async (condition, message) => {
        if (!(await js(condition))) throw Error(message);
      };
      await check(
        "!!document.querySelector('.locate') && document.querySelector('.launch').textContent.trim()==='安装'",
        "missing install/locate",
      );
      await check(
        "!!document.querySelector('[data-rail=genshin-global].selected')",
        "hidden selection",
      );
      const task = {
        id: "genshin-global",
        status: "running",
        done: 3,
        total: 8,
      };
      w.webContents.send("progress", { ...task, stage: "manifest" });
      await paint();
      await check(
        "document.querySelector('.launch').textContent.includes('读取清单') && !document.querySelector('.task-track')",
        "manifest must not show a placeholder percentage",
      );
      w.webContents.send("progress", { ...task, stage: "install" });
      await paint();
      await check(
        "document.querySelector('.launch').textContent.includes('37.5%') && !!document.querySelector('.task-track')",
        "home progress failed",
      );
      await click(".swap");
      await check(
        "!!document.querySelector('[data-rail=genshin].selected') && !document.querySelector('.task-track')",
        "region switch failed",
      );
      await click(".swap");
      w.webContents.send("progress", {
        ...task,
        status: "paused",
        stage: "install",
      });
      await paint();
      await check(
        "/已暂停.*37[.]5%/.test(document.querySelector('.launch').textContent)",
        "paused progress lost",
      );
      w.webContents.send("progress", { ...task, status: "cancelled" });
      await wait(2200);
      await paint();
      fs.writeFileSync(
        "work/rc5-home.png",
        (await w.webContents.capturePage()).resize({ width: 960 }).toPNG(),
      );
      w.setSize(960, 620);
      await click(".more");
      await check(
        "document.querySelectorAll('[data-rail]').length>5",
        "expand failed",
      );
      await js("document.querySelector('.rail').scrollTop=600");
      await click(".more");
      await check(
        "document.querySelectorAll('[data-rail]').length===5 && document.querySelector('aside').getBoundingClientRect().height<410 && document.querySelector('.rail').scrollTop===0 && !!document.querySelector('[data-rail=genshin-global].selected')",
        "collapse failed",
      );
      w.setSize(1280, 760);
      await click("nav button:nth-child(2)");
      await click("[data-region=all]");
      await wait(1000);
      await paint();
      await check(
        "!document.querySelector('.mode,.pin') && !!document.querySelector('[data-game=genshin] .region') && !document.querySelector('[data-game=rail] .region')",
        "library density",
      );
      fs.writeFileSync(
        "work/groups.png",
        (await w.webContents.capturePage()).resize({ width: 1060 }).toPNG(),
      );
      await click("[data-game=genshin] .manage");
      await check("!!document.querySelector('.danger')", "missing uninstall");
      await click("form button:first-of-type");
      await click("[data-region=global]");
      await check(
        "document.querySelectorAll('.tile').length===1 && !!document.querySelector('[data-game=genshin-global]')",
        "region filter failed",
      );
      await click(".tile button");
      await click(".settings-button");
      await check(
        "document.querySelectorAll('.storage').length===2",
        "missing storage settings",
      );
      fs.writeFileSync(
        "work/rc5-settings.png",
        (await w.webContents.capturePage()).resize({ width: 960 }).toPNG(),
      );
      if (process.env.LUNAPORT_NET_TEST === "1") {
        await click(".settings-button");
        log(
          await js(
            "window.luna.call('launcherCheck').then(x=>'GitHub direct '+(x||'ok'),e=>String(e))",
          ),
        );
        await js("window.luna.call('proxies',{launcher:{mode:'system'}})");
        log(
          await js(
            "window.luna.call('launcherCheck').then(x=>'GitHub system '+(x||'ok'),e=>String(e))",
          ),
        );
        await js("window.luna.call('proxies',{})");
      }
      await click(".network summary");
      await js(
        "const os=document.querySelector('[data-proxy=global]');os.value='custom';os.dispatchEvent(new Event('change'))",
      );
      await js(
        "const address=document.querySelector('.network input');address.value='127.0.0.1:7890';address.dispatchEvent(new Event('input'))",
      );
      await click(".save-network");
      await check(
        "window.luna.call('load').then(x=>x.proxies.global.address==='http://127.0.0.1:7890' && x.proxies.cn.mode==='direct' && x.proxies.launcher.mode==='direct')",
        "proxy scope failed",
      );
      await js(
        "document.querySelector('.network').scrollIntoView({block:'center'})",
      );
      await wait(4900);
      await paint();
      fs.writeFileSync(
        "work/network.png",
        (await w.webContents.capturePage()).resize({ width: 960 }).toPNG(),
      );
      await js("window.luna.call('proxies',{})");
      await click("label.entry input[type=checkbox]");
      if (!(await js("window.luna.call('load').then(x=>x.reduced)")))
        throw Error("motion preference failed");
      // Real IPC, isolated test profile. No process is launched or uninstalled.
      const { dialog, shell } = require("electron");
      const fixture = require("node:path").join(
        app.getPath("userData"),
        "GenshinImpact.exe",
      );
      fs.writeFileSync(fixture, "fixture");
      const open = dialog.showOpenDialog,
        external = shell.openExternal;
      let target;
      try {
        dialog.showOpenDialog = async () => ({
          canceled: false,
          filePaths: [fixture],
        });
        shell.openExternal = async (url) => {
          target = url;
        };
        await click(".project-link");
        if (target !== "https://github.com/azathrix/LunaPort")
          throw Error("GitHub link failed");
        await click(".project-link + .project-link");
        if (target !== "https://azathrix.github.io/LunaPort/")
          throw Error("website link failed");
        const linked = await js(
          "window.luna.call('locate',{id:'genshin-global'})",
        );
        const row = linked.rows.find((x) => x.id === "genshin-global");
        if (!row.ready || row.exe !== fixture || row.managedInstall)
          throw Error("locate failed");
        const collision = await js(
          "window.luna.call('save',{id:'genshin',name:'test',exe:" +
            JSON.stringify(fixture) +
            "}).then(()=>false,e=>String(e).includes('国服和外服'))",
        );
        if (!collision) throw Error("shared EXE accepted");
        await js("window.luna.call('uninstall',{id:'genshin-global'})");
        if (target !== "ms-settings:appsfeatures" || !fs.existsSync(fixture))
          throw Error("external uninstall failed");
      } finally {
        dialog.showOpenDialog = open;
        shell.openExternal = external;
      }
      await require("./management-smoke.cjs")(js, app);
      log("UX OK");
    }
    // Verify both minimize paths without showing the smoke window on restore.
    const { hide, show, focus } = w;
    let hidden = 0;
    try {
      w.hide = () => hidden++;
      w.show = w.focus = () => {};
      await js("window.luna.call('prefs',{trayOnLaunch:false})");
      await js("window.luna.call('window','min')");
      if (hidden !== 1) throw Error("manual minimize did not hide to tray");
      w.emit("minimize");
      if (hidden !== 1) throw Error("duplicate tray minimize");
      app.emit("second-instance");
      w.emit("minimize");
      if (hidden !== 2) throw Error("system minimize did not hide to tray");
    } finally {
      Object.assign(w, { hide, show, focus });
    }
    log("OK");
  } catch (e) {
    log(e.stack);
    app.exit(1);
    return;
  }
  app.quit();
};
