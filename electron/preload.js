const { contextBridge, ipcRenderer } = require("electron");

// Jembatan aman (kompatibel penuh dengan kontrak window.lockin.* + dukungan seek/shuffle/repeat)
contextBridge.exposeInMainWorld("lockin", {
  toggle: (next) => ipcRenderer.invoke("pill:toggle", next),
  open: (route) => ipcRenderer.send("pill:open", route),
  quit: () => ipcRenderer.send("pill:quit"),
  sembunyikan: () => ipcRenderer.send("pill:sembunyi"),
  prefs: () => ipcRenderer.invoke("prefs:get"),
  setPrefs: (isi) => ipcRenderer.invoke("prefs:set", isi),
  onPrefs: (cb) => ipcRenderer.on("pill:prefs", (_e, p) => cb(p)),
  istirahat: (menit) => ipcRenderer.send("pill:istirahat", menit),
  view: (nama) => ipcRenderer.invoke("pill:view", nama),
  aksi: (nama, nilai) => ipcRenderer.invoke("pill:aksi", nama, nilai),
  media: (aksi, nilai) =>
    aksi ? ipcRenderer.invoke("pill:media", aksi, nilai) : ipcRenderer.invoke("media:now"),
  lirik: (isi) => ipcRenderer.invoke("media:lirik", isi),
  sysInfo: () => ipcRenderer.invoke("pill:sysinfo"),
  onState: (cb) => ipcRenderer.on("pill:state", (_e, v) => cb(v)),
  onWake: (cb) => ipcRenderer.on("pill:wake", () => cb()),
  onNotifToast: (cb) => ipcRenderer.on("pill:toast", (_e, n) => cb(n)),
  capsule: (mode) => ipcRenderer.send("pill:capsule", mode),
  hover: (over) => ipcRenderer.send("pill:hover", over),
  remind: () => ipcRenderer.send("pill:remind"),
  speak: (uint8) => ipcRenderer.invoke("voice:add", uint8),
  data: () => ipcRenderer.invoke("island:data"),
  create: (isi) => ipcRenderer.invoke("pill:create", isi),
  month: (ym) => ipcRenderer.invoke("pill:month", ym),
  ask: (teks) => ipcRenderer.invoke("pill:ask", teks),
  notif: (tandai) => ipcRenderer.invoke("pill:notif", tandai),
  task: (isi) => ipcRenderer.invoke("pill:task", isi),
  meeting: (data) => ipcRenderer.invoke("pill:meeting", data),
  // Integrasi Google Calendar (Libur Nasional/Internasional, iCal .ics, & OAuth 2.0 2-arah)
  gcalStatus: () => ipcRenderer.invoke("gcal:status"),
  gcalSave: (cfg) => ipcRenderer.invoke("gcal:save", cfg),
  gcalLogin: () => ipcRenderer.invoke("gcal:login"),
  gcalLogout: () => ipcRenderer.invoke("gcal:logout"),
  gcalSync: (ym) => ipcRenderer.invoke("gcal:sync", ym),
});
