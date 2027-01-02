const { contextBridge, ipcRenderer } = require("electron");
contextBridge.exposeInMainWorld("panel", {
  get: () => ipcRenderer.invoke("panel:get"),
  drawn: (id, height) => ipcRenderer.invoke("panel:drawn", id, height),
  answer: (id, what) => ipcRenderer.invoke("panel:answer", id, what),
  onAsk: (f) => ipcRenderer.on("panel:ask", (_, r) => f(r)),
  onPicture: (f) => ipcRenderer.on("panel:picture", (_, s) => f(s)),
});
contextBridge.exposeInMainWorld("texts", { language: () => ipcRenderer.sendSync("text:language"), phrase: (s) => ipcRenderer.sendSync("text:phrase", s), onLanguage: (f) => ipcRenderer.on("text:language", (_, l) => f(l)) });
