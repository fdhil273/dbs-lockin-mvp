const { contextBridge, ipcRenderer } = require("electron");

// Jembatan minimal: halaman pill tak pernah dapat akses Node.
contextBridge.exposeInMainWorld("lockin", {
  toggle: (next) => ipcRenderer.invoke("pill:toggle", next),
  open: (route) => ipcRenderer.send("pill:open", route),
  quit: () => ipcRenderer.send("pill:quit"),
  onState: (cb) => ipcRenderer.on("pill:state", (_e, v) => cb(v)),
  hover: (over) => ipcRenderer.send("pill:hover", over),
  remind: () => ipcRenderer.send("pill:remind"),
  // Rekaman suara -> { transcript, created, error }
  speak: (uint8) => ipcRenderer.invoke("voice:add", uint8),
  // Ringkasan jadwal/tugas untuk pulau
  data: () => ipcRenderer.invoke("island:data"),
});
