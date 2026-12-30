const { contextBridge, ipcRenderer } = require("electron");
contextBridge.exposeInMainWorld("panel", {
  get: () => ipcRenderer.invoke("panel:get"),
  drawn: (id, height) => ipcRenderer.invoke("panel:drawn", id, height),
  answer: (id, what) => ipcRenderer.invoke("panel:answer", id, what),
  onAsk: (f) => ipcRenderer.on("panel:ask", (_, r) => f(r)),
  onPicture: (f) => ipcRenderer.on("panel:picture", (_, s) => f(s)),
});
