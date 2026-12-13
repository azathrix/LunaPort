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
  async selfTest(count: number, version: string) {
    const find = (selector: string) => {
      const element = document.querySelector<HTMLElement>(selector);
      if (!element) throw new Error(selector);
      return element;
    };
    const click = async (selector: string) => {
      find(selector).click();
      await Promise.resolve();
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
