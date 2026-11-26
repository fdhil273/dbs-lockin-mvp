const { contextBridge, ipcRenderer } = require("electron");

// Jembatan aman untuk mainWindow (Next.js app) menuju fitur desktop LockIn.
contextBridge.exposeInMainWorld("lockinApp", {
  isElectron: true,
  getMeetingSources: () => ipcRenderer.invoke("meeting:sources"),
  selectMeetingSource: (sourceId) => ipcRenderer.invoke("meeting:pick", sourceId),
  launchIsland: () => ipcRenderer.invoke("app:launch-island"),
  getIslandStatus: () => ipcRenderer.invoke("app:island-status"),
  getSharedPrefs: () => ipcRenderer.invoke("shared:get"),
  setSharedPrefs: (patch) => ipcRenderer.invoke("shared:set", patch),
  setIslandEnabled: (enabled) => ipcRenderer.invoke("app:set-island-enabled", enabled),
  clearLocalData: () => ipcRenderer.invoke("app:clear-local-data"),
  saveRuntimeKeys: (keys) => ipcRenderer.invoke("app:save-runtime-keys", keys),
  getRuntimeKeysStatus: () => ipcRenderer.invoke("app:runtime-keys-status"),
  onSharedPrefs: (cb) => {
    const handler = (_e, p) => cb(p);
    ipcRenderer.on("shared:prefs", handler);
    return () => ipcRenderer.removeListener("shared:prefs", handler);
  },
});
