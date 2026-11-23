// Alat bantu: render pill.html di jendela sungguhan lalu simpan PNG-nya.
// Pakai: electron.exe electron/shot.js --out=hasil.png [--open]
const { app, BrowserWindow, ipcMain } = require("electron");
const os = require("os");
// Folder data sendiri: kalau app asli sedang jalan, cache-nya tak bentrok.
app.setPath("userData", path0 = require("path").join(os.tmpdir(), "lockin-shot"));
const path = require("path");
const fs = require("fs");

const arg = (name, def) => {
  const hit = process.argv.find((a) => a.startsWith("--" + name));
  return hit ? (hit.includes("=") ? hit.split("=")[1] : true) : def;
};

const OUT = arg("out", path.join(__dirname, "..", "sync", "pill-shot.png"));
const OPEN = !!arg("open", false);
const SIZE = arg("size", "");

// Data palsu supaya tampilan terisi, tanpa perlu server/DB.
const DEMO = {
  todayTasks: [{ id: "t1", title: "Rekam video demo", at: new Date().toISOString(), quadrant: "Q1" }],
  name: "Achmad",
  now: new Date().toISOString(),
  todayEvents: [
    { id: "1", title: "Rapat tim LockIn", at: new Date(Date.now() + 3600e3).toISOString() },
    { id: "2", title: "Konsultasi pembimbing", at: new Date(Date.now() + 7200e3).toISOString() },
  ],
  nextEvents: [],
  overdue: [{ id: "3", title: "Rekam video demo", at: new Date(Date.now() - 86400e3).toISOString() }],
  overdueCount: 1,
  soon: [{ id: "4", title: "Latihan Q&A juri", at: new Date(Date.now() + 86400e3).toISOString(), quadrant: "Q1" }],
  noDate: [],
  week: Array.from({ length: 7 }, (_, i) => ({
    date: new Date(Date.now() + i * 86400e3).toISOString(),
    count: [2, 1, 0, 3, 1, 0, 2][i],
    event: i % 3 === 0,
    late: i === 0,
  })),
  dueSoon: [{ id: "5", title: "Kirim link Drive ke juri", at: new Date(Date.now() + 25 * 60e3).toISOString() }],
  counts: { open: 5, done: 2, events: 3 },
};

ipcMain.handle("island:data", () => DEMO);
const bulanIni = new Date().toISOString().slice(0,7);
ipcMain.handle("pill:month", () => ({
  ym: bulanIni,
  awal: new Date().toISOString(),
  hari: {
    [bulanIni + "-13"]: { tugas: [{ id: "a", title: "Rekam video demo", status: "TODO", at: new Date().toISOString() }], acara: [{ id: "b", title: "Rapat tim", at: new Date().toISOString() }] },
    [bulanIni + "-17"]: { tugas: [{ id: "c", title: "Submit WAICY", status: "TODO", at: new Date().toISOString() }], acara: [] },
    [bulanIni + "-21"]: { tugas: [], acara: [{ id: "d", title: "Konsultasi pembimbing", at: new Date().toISOString() }] },
  },
}));
ipcMain.handle("prefs:get", () => ({ mode: "sedang", scale: 1, align: "tengah", tabOrder: ["hari","kalender","buat"], hiddenTabs: [], miniClock: "waktu", lyricsOffset: 0, hotkey: "Control+Space", yieldFullscreen: true, hideInCaptures: false }));
ipcMain.handle("prefs:set", () => ({ ok: true }));
ipcMain.on("pill:istirahat", () => {});
ipcMain.handle("media:now", () => ({ ada: true, judul: "Kami Belum Tentu", artis: ".Feast", posisi: 46, durasi: 233, status: "Playing" }));
ipcMain.handle("media:lirik", () => ({ baris: [{ t: 45.4, teks: "Tiang masih berdiri" }, { t: 48, teks: "Bendera makin tinggi" }] }));
ipcMain.handle("pill:task", () => ({ ok: true }));
ipcMain.handle("pill:meeting", () => ({ title: "Rapat 14 Nov 2026 09.10", summary: "Ringkasan: tim menyepakati demo direkam Minggu." }));
ipcMain.handle("pill:notif", () => ({ belum: 2, rows: [
  { id: "1", title: "Budi bergabung ke project", body: "Sekarang editor di \"LockIn\".", read: false, createdAt: new Date().toISOString() },
  { id: "2", title: "Kamu ditambahkan ke \"SmartRPL\"", body: "Peranmu: editor.", read: true, createdAt: new Date().toISOString() },
] }));
ipcMain.handle("pill:create", () => ({ ok: true, title: "contoh" }));
ipcMain.handle("pill:ask", () => ({ transcript: "contoh", created: [] }));
ipcMain.handle("pill:toggle", (_e, v) => v);
ipcMain.handle("voice:add", () => ({ error: "mode tangkapan layar" }));
ipcMain.on("pill:hover", () => {});
ipcMain.on("pill:open", () => {});
ipcMain.on("pill:quit", () => {});

app.whenReady().then(async () => {
  const win = new BrowserWindow({
    width: { kecil: 470, sedang: 520, besar: 610 }[SIZE || "sedang"] || 520,
    height: { kecil: 280, sedang: 320, besar: 380 }[SIZE || "sedang"] || 320,
    show: false,
    frame: false,
    transparent: true,
    backgroundColor: "#00000000",
    webPreferences: {
      preload: path.join(__dirname, "preload.js"),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
    },
  });

  await win.loadFile(path.join(__dirname, "pill.html"));
  win.webContents.send("pill:state", OPEN);
  // Matikan animasi supaya tangkapan layar tak menangkap momen tengah transisi.
  await win.webContents.insertCSS("*,*::before,*::after{transition:none !important;animation:none !important}");
  await win.webContents.executeJavaScript("document.body.getBoundingClientRect().width");
  if (SIZE) await win.webContents.executeJavaScript(`document.body.classList.remove("mode-kecil","mode-sedang","mode-besar"); document.body.classList.add("mode-${SIZE}");`);
  await new Promise((r) => setTimeout(r, 900));

  const img = await win.webContents.capturePage();
  fs.writeFileSync(OUT, img.toPNG());

  // Ukuran asli elemen, langsung dari DOM (bukan tebakan dari piksel).
  const ukur = await win.webContents.executeJavaScript(`(() => {
    const i = document.getElementById('island').getBoundingClientRect();
    const p = document.querySelector('.panel').getBoundingClientRect();
    const c = document.querySelector('.cap').getBoundingClientRect();
    return JSON.stringify({
      island: [Math.round(i.width), Math.round(i.height)],
      panel: [Math.round(p.width), Math.round(p.height)],
      cap: [Math.round(c.width), Math.round(c.height)],
      open: document.body.classList.contains('open'),
      kotakDaftar: (() => { const el = document.querySelector('.daftar'); if (!el) return null; const r = el.getBoundingClientRect(); return [Math.round(r.width), Math.round(r.height), el.children.length, el.scrollHeight]; })(),
      kotakHari: (() => { const el = document.getElementById('listToday'); if (!el) return null; const r = el.getBoundingClientRect(); return [Math.round(r.width), Math.round(r.height), el.innerHTML.slice(0,40)]; })(),
      kotakAi: (() => { const e = document.querySelector('.ai'); if(!e) return null; const r=e.getBoundingClientRect(); return [Math.round(r.top), Math.round(r.height), Math.round(r.width)]; })(),
      kotakAksi: (() => { const e = document.querySelector('.aksi'); if(!e) return null; const r=e.getBoundingClientRect(); return [Math.round(r.top), Math.round(r.height), Math.round(r.scrollWidth), Math.round(r.clientWidth)]; })(),
      rectSemua: (() => { const sel=['.panel','.head','.body1','.strip','.daftar','.ai','.aksi','.hasil']; const o={}; for (const s of sel) { const e=document.querySelector(s); if(!e) { o[s]=null; continue; } const r=e.getBoundingClientRect(); o[s]=[Math.round(r.top),Math.round(r.height)]; } return o; })(),
      luber: (() => { const el = document.querySelector(".panel"); return el.scrollHeight - el.clientHeight; })(),
      capText: document.querySelector('.cap').innerText.replace(/\\n/g, ' | '),
      anakPanel: [...document.querySelector('.panel').children].map(e =>
        e.className + ':' + Math.round(e.getBoundingClientRect().height))
    });
  })()`);

  console.log("SHOT " + OUT + " " + JSON.stringify(img.getSize()) + " open=" + OPEN + " ukur=" + ukur);
  app.quit();
});
