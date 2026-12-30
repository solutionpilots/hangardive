const { contextBridge, ipcRenderer } = require("electron");
const call = (name) => async (...a) => { const r = await ipcRenderer.invoke(`settings:${name}`, ...a); return r; };
contextBridge.exposeInMainWorld("settings", { get: call("get"), look: call("look"), save: call("save"), remove: call("remove"), role: call("role"), test: call("try"), vault: call("vault"), open: call("open"), report: call("report"), login: call("login"), loginEdit: call("login-edit"), import: call("import"), importAdd: call("import-add"), importEnd: call("import-end"), logout: call("logout"), token: call("token"), words: call("words"), panel: call("panel"), client: call("client"), clientAll: call("client-all"), mode: call("mode"), release: call("release"),
  updates: call("updates"), updateLook: call("update-look"), updateLoad: call("update-load"), updateSkip: call("update-skip"), updateRestart: call("update-restart"), updateAuto: call("update-auto"), onUpdates: (f) => ipcRenderer.on("updates", () => f()),
  spaceAdd: call("space-add"), spaceUpdate: call("space-update"), spaceRemove: call("space-remove"), spaceForget: call("space-forget"),
  programs: call("programs"), connect: call("connect"),
  target: call("target"), browser: call("browser"),
  machines: call("machines"), add: call("machine-add"), update: call("machine-update"), share: call("machine-share"), setUp: call("machine-setUp"), show: call("machine-show"), restore: call("machine-restore"), eject: call("machine-eject"), attach: call("machine-attach"), reveal: call("machine-reveal"), log: call("machine-log"), trash: call("machine-remove"),
  onMachines: (f) => ipcRenderer.on("machines", () => f()), onFar: (f) => ipcRenderer.on("far", (_, p) => f(p)), onTab: (f) => ipcRenderer.on("tab", (_, t) => f(t)) });
