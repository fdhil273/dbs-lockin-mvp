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
  onSharedPrefs: (cb) => {
    const handler = (_e, p) => cb(p);
    ipcRenderer.on("shared:prefs", handler);
    return () => ipcRenderer.removeListener("shared:prefs", handler);
  },
});
