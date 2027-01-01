const { contextBridge, ipcRenderer } = require("electron");
contextBridge.exposeInMainWorld("report", { get: () => ipcRenderer.invoke("report:get"), open: () => ipcRenderer.invoke("report:open"), save: () => ipcRenderer.invoke("report:save") });
contextBridge.exposeInMainWorld("texts", { language: () => ipcRenderer.sendSync("text:language"), phrase: (s) => ipcRenderer.sendSync("text:phrase", s), onLanguage: (f) => ipcRenderer.on("text:language", (_, l) => f(l)) });
