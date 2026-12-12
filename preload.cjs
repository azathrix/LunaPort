const { contextBridge, ipcRenderer, webUtils } = require("electron");
contextBridge.exposeInMainWorld("luna", {
  ready: (count) => ipcRenderer.send("ready-test", count),
  call: (action, arg) => ipcRenderer.invoke("call", action, arg),
  path: (file) => webUtils.getPathForFile(file),
  progress: (fn) => ipcRenderer.on("progress", (_, p) => fn(p)),
});
