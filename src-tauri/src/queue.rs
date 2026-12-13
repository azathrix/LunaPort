use crate::*;
use crate::{plans::Plan, storage::Paths};
use std::time::Instant;
use tauri::Emitter;

pub struct Job {
    pub view: V,
    dirs: Paths,
    meta: Option<Arc<Plan>>,
    stop: Stop,
}
impl Job {
    fn status(&self) -> &str {
        s(&self.view["status"])
    }
    fn emit(&self, app: &App) {
        let _ = app.emit("progress", &self.view);
    }
}
impl Library {
    pub fn busy(&self, id: &str) -> bool {
        self.locked.contains(id)
            || self.active.as_deref() == Some(id)
            || self
                .jobs
                .get(id)
                .is_some_and(|j| matches!(j.status(), "running" | "queued" | "paused"))
    }
    pub fn enqueue(&mut self, id: &str, app: &App) -> Result<()> {
        if self.busy(id) {
            return Ok(());
        }
        ensure!(!self.installing, "月港正在更新");
        let g = self.game(id)?;
        let meta = if yes(&g["direct"]) {
            None
        } else {
            Some(self.manifests.get(id).context("请先检查更新")?.clone())
        };
        let dirs = storage::paths(self, &g)?;
        let view = json!({"id":id,"status":"queued","stage":"manifest","done":0,"total":meta.as_ref().map_or(1,|x|x.total),"root":dirs.root});
        let j = Job {
            view,
            dirs,
            meta,
            stop: Stop::default(),
        };
        j.emit(app);
        self.jobs.insert(id.into(), j);
        self.order.push_back(id.into());
        Ok(())
    }
    pub fn control(&mut self, app: &App, id: &str, action: &str) -> Result<()> {
        let Some(job) = self.jobs.get(id) else {
            return Ok(());
        };
        let retry = action == "resume" && job.status() == "error";
        let next = if retry {
            Some(storage::paths(self, &self.game(id)?)?)
        } else {
            None
        };
        let job = self.jobs.get_mut(id).unwrap();
        if action == "resume" && matches!(job.status(), "error" | "paused") {
            if let Some(d) = next {
                job.view["root"] = json!(d.root);
                job.dirs = d
            }
            job.stop = Stop::default();
            job.view["status"] = json!("queued");
            job.view["error"] = V::Null;
            self.order.push_back(id.into());
        } else if (action == "cancel"
            && matches!(job.status(), "error" | "queued" | "running" | "paused"))
            || (action == "pause" && matches!(job.status(), "running" | "queued"))
        {
            job.stop.store(true, Ordering::Release);
            self.order.retain(|x| x != id);
            job.view["status"] = json!(if action == "pause" {
                "paused"
            } else {
                "cancelled"
            });
        }
        job.emit(app);
        Ok(())
    }
}
pub fn pump(app: &App, shared: &Shared) {
    let mut db = shared.lock();
    if db.pumping || db.order.is_empty() {
        return;
    }
    db.pumping = true;
    let shared = shared.clone();
    let app = app.clone();
    std::thread::spawn(move || loop {
        let (id, stop, meta, dirs) = {
            let mut lib = shared.lock();
            let Some(id) = lib.order.pop_front() else {
                lib.pumping = false;
                break;
            };
            let Some(j) = lib.jobs.get_mut(&id) else {
                continue;
            };
            if j.status() != "queued" {
                continue;
            }
            j.view["status"] = json!("running");
            j.view["stage"] = json!("manifest");
            j.emit(&app);
            let parts = (id.clone(), j.stop.clone(), j.meta.clone(), j.dirs.clone());
            lib.active = Some(id);
            parts
        };
        let result = run(&shared, &app, &id, &stop, meta, &dirs);
        let mut lib = shared.lock();
        lib.active = None;
        if let Some(job) = lib.jobs.get_mut(&id) {
            if !Arc::ptr_eq(&job.stop, &stop) || stop.load(Ordering::Acquire) {
                continue;
            }
            if let Err(err) = result {
                job.view["status"] = json!("error");
                job.view["error"] = json!(err.to_string())
            } else {
                job.view["status"] = json!("done");
                job.view["stage"] = json!("");
            }
            job.emit(&app);
        }
    });
}
fn run(
    shared: &Shared,
    app: &App,
    id: &str,
    stop: &Stop,
    meta: Option<Arc<Plan>>,
    dirs: &Paths,
) -> Result<()> {
    let (g, proxy) = {
        let lib = shared.lock();
        let g = lib.game(id)?;
        let proxy = lib.proxy(s(&g["region"]))?;
        (g, proxy)
    };
    let c = net::client(&proxy, false)?;
    let plan = if let Some(p) = meta {
        p
    } else if g["indexUrl"].is_string() {
        Arc::new(plans::waves(&c, &g, stop)?)
    } else {
        Arc::new(plans::sophon(&c, &g, stop)?)
    };
    let report = |done| {
        let mut lib = shared.lock();
        if let Some(j) = lib.jobs.get_mut(id) {
            if !Arc::ptr_eq(&j.stop, stop) || stop.load(Ordering::Acquire) {
                return;
            }
            j.view["stage"] = json!("install");
            j.view["done"] = json!(done);
            j.view["total"] = json!(plan.total);
            j.emit(app);
        }
    };
    report(0);
    let mut last = Instant::now();
    let exe = transfer::stage(&c, &plan, &g, dirs, stop, |done| {
        if last.elapsed() >= Duration::from_millis(200) || done == plan.total {
            last = Instant::now();
            report(done)
        }
    })?;
    let mut lib = shared.lock();
    running(stop)?;
    lib.edit(|data| {
        let b = &mut data["items"][id];
        if !b["packageRoot"].is_string()
            && !b["directRoot"].is_string()
            && !yes(&g["managedInstall"])
            && yes(&g["ready"])
        {
            b["originalExe"] = g["exe"].clone();
        }
        b["exe"] = json!(exe);
        b["local"] = json!(plan.version);
        b[if yes(&g["direct"]) {
            "directRoot"
        } else {
            "packageRoot"
        }] = json!(dirs.root);
    })?;
    lib.remote.remove(id);
    Ok(())
}

pub fn check(shared: &Shared, app: &App, args: &V) -> Result<V> {
    let (games, proxies) = {
        let mut lib = shared.lock();
        // A failed check must not leave an obsolete version or manifest actionable.
        for id in array(&args["ids"]).iter().filter_map(V::as_str) {
            lib.remote.remove(id);
            lib.manifests.remove(id);
        }
        let games = lib
            .ids()
            .iter()
            .map(|id| lib.game(id))
            .collect::<Result<Vec<_>>>()?;
        (games, net::normalize(&lib.data["proxies"])?)
    };
    let requested = |x: &V| array(&args["ids"]).contains(&x["id"]);
    let mut errors = Vec::new();
    // A single branch request covers every installed game of the same region.
    std::thread::scope(|scope| {
        let mut checks = Vec::new();
        for region in ["cn", "global"] {
            let list = games
                .iter()
                .filter(|x| requested(x) && x["region"] == region && x["biz"].is_string())
                .collect::<Vec<_>>();
            if !list.is_empty() {
                let proxy = &proxies[region];
                checks.push(scope.spawn(move || -> Result<()> {
                    let c = net::client(proxy, false)?;
                    let global = region == "global";
                    let d = net::query(&c, global, "getGameBranches")?;
                    let online = yes(&shared.lock().data["art"]);
                    let art = if online {
                        net::query(&c, global, "getAllGameBasicInfo").unwrap_or_default()
                    } else {
                        V::Null
                    };
                    let mut lib = shared.lock();
                    for g in list {
                        let id = s(&g["id"]);
                        lib.remote.remove(id);
                        if let Some(b) = array(&d["game_branches"])
                            .iter()
                            .find(|b| net::branch_matches(g, &b["game"]))
                        {
                            let tag = &b["main"]["tag"];
                            if catalog::version(s(tag)).is_none() {
                                continue;
                            }
                            let cover = array(&art["game_info_list"])
                                .iter()
                                .find(|v| v["game"]["id"] == b["game"]["id"])
                                .map(|v| &v["backgrounds"][0]["background"]["url"]);
                            lib.remote.insert(
                                id.into(),
                                json!({"remote":tag,"pre":b["pre_download"]["tag"],"art":cover}),
                            );
                        }
                    }
                    Ok(())
                }));
            }
        }
        for g in games
            .iter()
            .filter(|g| requested(g) && g["indexUrl"].is_string())
        {
            let proxy = &proxies[s(&g["region"])];
            checks.push(scope.spawn(move || -> Result<()> {
                let c = net::client(proxy, false)?;
                let d = net::get(&c, s(&g["indexUrl"]))?;
                let tag = &d["resourcePacks"]["common"]["version"];
                ensure!(catalog::version(s(tag)).is_some(), "鸣潮资源版本不可用");
                let local = if g["directRoot"].is_null() {
                    launch::installed(path(&g["exe"]))?
                } else {
                    None
                };
                let mut lib = shared.lock();
                let id = s(&g["id"]);
                if lib.game(id).is_ok_and(|x| x["exe"] == g["exe"]) {
                    let pre = &d["predownload"]["resourcePacks"]["common"]["version"];
                    lib.remote
                        .insert(id.into(), json!({"remote":tag,"pre":pre,"local":local}));
                }
                Ok(())
            }));
        }
        for handle in checks {
            match handle.join() {
                Ok(Err(e)) => errors.push(e.to_string()),
                Err(_) => errors.push("版本查询失败".into()),
                _ => (),
            }
        }
    });
    for g in games
        .iter()
        .filter(|g| requested(g) && g["source"].is_string())
    {
        let id = s(&g["id"]);
        let result = net::client(&proxies[s(&g["region"])], false)
            .and_then(|c| plans::custom(&c, s(&g["source"])));
        let mut lib = shared.lock();
        if lib.data["items"][id]["source"] != g["source"] {
            continue;
        }
        lib.manifests.remove(id);
        lib.remote.remove(id);
        match result {
            Ok(m) => {
                lib.remote.insert(id.into(), json!({"remote":m.version}));
                lib.manifests.insert(id.into(), Arc::new(m));
            }
            Err(e) => errors.push(format!("{} · {e}", s(&g["name"]))),
        }
    }
    let mut lib = shared.lock();
    if lib.first_check && yes(&lib.data["managed"]) && !lib.test && !lib.installing {
        for id in lib.manifests.keys().cloned().collect::<Vec<_>>() {
            let g = lib.game(&id)?;
            if requested(&g) && yes(&g["ready"]) && yes(&g["update"]) {
                lib.enqueue(&id, app)?;
            }
        }
    }
    lib.first_check = false;
    let mut snap = lib.snapshot()?;
    snap["errors"] = json!(errors);
    drop(lib);
    pump(app, shared);
    Ok(snap)
}
