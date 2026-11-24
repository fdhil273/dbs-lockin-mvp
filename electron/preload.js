const { contextBridge, ipcRenderer } = require("electron");

// Jembatan minimal: halaman pill tak pernah dapat akses Node.
contextBridge.exposeInMainWorld("lockin", {
  toggle: (next) => ipcRenderer.invoke("pill:toggle", next),
  open: (route) => ipcRenderer.send("pill:open", route),
  quit: () => ipcRenderer.send("pill:quit"),
  sembunyikan: () => ipcRenderer.send("pill:sembunyi"),
  // Setelan pill (ukuran, posisi, hotkey, lirik, dsb)
  prefs: () => ipcRenderer.invoke("prefs:get"),
  setPrefs: (isi) => ipcRenderer.invoke("prefs:set", isi),
  onPrefs: (cb) => ipcRenderer.on("pill:prefs", (_e, p) => cb(p)),
  istirahat: (menit) => ipcRenderer.send("pill:istirahat", menit),
  // Lagu yang sedang diputar + lirik sinkron
  view: (nama) => ipcRenderer.invoke("pill:view", nama),
  aksi: (nama, nilai) => ipcRenderer.invoke("pill:aksi", nama, nilai),
  media: () => ipcRenderer.invoke("media:now"),
  lirik: (isi) => ipcRenderer.invoke("media:lirik", isi),
  onState: (cb) => ipcRenderer.on("pill:state", (_e, v) => cb(v)),
  hover: (over) => ipcRenderer.send("pill:hover", over),
  remind: () => ipcRenderer.send("pill:remind"),
  // Rekaman suara -> { transcript, created, error }
  speak: (uint8) => ipcRenderer.invoke("voice:add", uint8),
  // Ringkasan jadwal/tugas untuk pulau
  data: () => ipcRenderer.invoke("island:data"),
  // Pill mandiri: buat tugas/acara & kalender sebulan
  create: (isi) => ipcRenderer.invoke("pill:create", isi),
  month: (ym) => ipcRenderer.invoke("pill:month", ym),
  // Kirim teks ke jalur AI yang sama dengan suara
  ask: (teks) => ipcRenderer.invoke("pill:ask", teks),
  notif: (tandai) => ipcRenderer.invoke("pill:notif", tandai),
  // Tandai selesai / hapus tugas, dan rekam rapat -> ringkasan di Notes
  task: (isi) => ipcRenderer.invoke("pill:task", isi),
  meeting: (data) => ipcRenderer.invoke("pill:meeting", data),
});
