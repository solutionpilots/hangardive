const { contextBridge, ipcRenderer } = require("electron");
contextBridge.exposeInMainWorld("report", { get: () => ipcRenderer.invoke("report:get"), open: () => ipcRenderer.invoke("report:open"), save: () => ipcRenderer.invoke("report:save") });
