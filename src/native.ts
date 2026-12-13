type Off = () => void;
type EventHandler<T> = (event: { payload: T }) => void;
type Native = {
  core: {
    invoke: <T>(cmd: string, args: Record<string, unknown>) => Promise<T>;
    convertFileSrc: (file: string) => string;
  };
  event: {
    listen: <T>(name: string, cb: EventHandler<T>) => Promise<Off>;
  };
};
const { core, event } = (
  window as Window &
    typeof globalThis & {
      __TAURI__: Native;
    }
).__TAURI__;

function listen<T>(name: string, callback: (payload: T) => void): Off {
  let active = true;
  const off = event.listen<T>(name, ({ payload }) => {
    if (active) callback(payload);
  });
  return () => {
    active = false;
    void off.then((dispose) => dispose());
  };
}

export const api = {
  async artwork(id: string, key: string, refresh: boolean) {
    const file = await core.invoke<string>("call", {
      action: "artwork",
      arg: { id, key, refresh },
    });
    return core.convertFileSrc(file) + (refresh ? "?retry=" + Date.now() : "");
  },
  async call(action: string, arg: unknown = {}) {
    const value = await core.invoke<any>("call", { action, arg });
    for (const row of value?.rows ?? []) {
      for (const key of ["picture", "icon"]) {
        const media = row[key];
        if (media?.path)
          row[key] = core.convertFileSrc(media.path) + "?v=" + media.stamp;
      }
    }
    return value;
  },
  // Only the isolated --self-test session disables startupCheck.
  async scanTest(count: number, version: string, expected: number) {
    document.querySelector<HTMLElement>("nav button:nth-child(2)")?.click();
    await Promise.resolve();
    const displayed = document.querySelectorAll("[data-game]").length;
    await core.invoke<void>("ready", {
      count,
      version,
      rendered: expected > 0 && expected === displayed,
      displayed,
    });
  },
  async selfTest(
    count: number,
    version: string,
    online: boolean,
    clearFixture: () => Promise<unknown>,
  ) {
    const find = (selector: string) => {
      const element = document.querySelector<HTMLElement>(selector);
      if (!element) throw new Error(selector);
      return element;
    };
    const click = async (selector: string) => {
      find(selector).click();
      await Promise.resolve();
    };
    const checkCatalog = async (region: string) => {
      const selector = ".discover [data-install='true']";
      for (let i = 0; i < 100; i++) {
        if (document.querySelector(selector)) break;
        await new Promise((resolve) => setTimeout(resolve, 100));
      }
      const card = find(selector);
      if (card.dataset.choice?.endsWith("-global") !== (region === "global"))
        throw new Error("Wrong region");
      await Promise.all(
        [...card.querySelectorAll("img")].map((image) => image.decode()),
      );
    };
    let rendered = false;
    try {
      find("[data-rail='local-test'] img");
      await click("nav button:nth-child(2)");
      await click("[data-region='local']");
      find("[data-game='local-test'] .badge");
      await click("nav button:nth-child(3)");
      find(".panel .path-row");
      find(".panel .entry");
      await click(".settings-button");
      await click(".network summary");
      for (const scope of ["launcher", "cn", "global", "local"]) {
        find("[data-proxy='" + scope + "']");
      }
      await click("nav button:first-child");
      find(".hero");
      await clearFixture();
      await click("nav button:nth-child(2)");
      find(".library.discover");
      if (online) await checkCatalog("cn");
      await click("[data-region='global']");
      find("[data-region='global'][aria-pressed='true']");
      if (online) await checkCatalog("global");
      await click("nav button:nth-child(3)");
      find(".panel .path-row");
      await click(".browse-games");
      find(".library.discover");
      rendered = true;
    } finally {
      await core.invoke<void>("ready", { count, version, rendered });
    }
  },
  drop: (fn: (file: string) => void) =>
    listen<{ paths: string[] }>("tauri://drag-drop", ({ paths }) =>
      fn(paths[0] ?? ""),
    ),
  progress: <T>(fn: (job: T) => void) => listen("progress", fn),
  launcherProgress: (fn: (percent: number) => void) =>
    listen("launcher-progress", fn),
};
