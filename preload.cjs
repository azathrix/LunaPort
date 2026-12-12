const { contextBridge, ipcRenderer, webUtils } = require("electron");
contextBridge.exposeInMainWorld("luna", {
  ready: (count) => ipcRenderer.send("ready-test", count),
  call: (action, arg) => ipcRenderer.invoke("call", action, arg),
  path: (file) => webUtils.getPathForFile(file),
  launcherProgress: (fn) => {
    const listener = (_, p) => fn(p);
    ipcRenderer.on("launcherProgress", listener);
    return () => ipcRenderer.off("launcherProgress", listener);
  },
  progress: (fn) => {
    const listener = (_, p) => fn(p);
    ipcRenderer.on("progress", listener);
    return () => ipcRenderer.off("progress", listener);
  },
});
