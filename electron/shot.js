// Alat bantu: render pill.html di jendela sungguhan lalu simpan PNG-nya.
// Pakai: electron.exe electron/shot.js --out=hasil.png [--open] [--view=agent|meeting|kalender|kontrol|musik]
const { app, BrowserWindow, ipcMain } = require("electron");
const os = require("os");
const path = require("path");
const fs = require("fs");

// Folder data sendiri: kalau app asli sedang jalan, cache-nya tak bentrok.
app.setPath("userData", path.join(os.tmpdir(), "lockin-shot"));

const arg = (name, def) => {
  const hit = process.argv.find((a) => a === "--" + name || a.startsWith("--" + name + "="));
  return hit ? (hit.includes("=") ? hit.split("=").slice(1).join("=") : true) : def;
};

const VALID_VIEWS = ["agent", "meeting", "kalender", "kontrol", "musik"];
const VIEW_ARG = String(arg("view", "") || "").trim().toLowerCase();
const VIEW = VALID_VIEWS.includes(VIEW_ARG) ? VIEW_ARG : "";
const OUT = arg("out", path.join(__dirname, "..", "sync", "pill-shot.png"));
const OPEN = !!arg("open", false) || !!VIEW;
const SIZE = arg("size", "");
const LANG = String(arg("lang", "") || "").trim().toLowerCase() === "en" ? "en" : "id";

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

const dNow = new Date();
const bulanIni = `${dNow.getFullYear()}-${String(dNow.getMonth() + 1).padStart(2, "0")}`;

ipcMain.handle("island:data", () => DEMO);
ipcMain.handle("pill:month", () => ({
  ym: bulanIni,
  awal: new Date().toISOString(),
  hari: {
    [bulanIni + "-13"]: { tugas: [{ id: "a", title: "Rekam video demo", status: "TODO", at: new Date().toISOString() }], acara: [{ id: "b", title: "Rapat tim", at: new Date().toISOString() }] },
    [bulanIni + "-17"]: { tugas: [{ id: "c", title: "Submit WAICY", status: "TODO", at: new Date().toISOString() }], acara: [] },
    [bulanIni + "-21"]: { tugas: [], acara: [{ id: "d", title: "Konsultasi pembimbing", at: new Date().toISOString() }] },
  },
}));
ipcMain.handle("prefs:get", () => ({
  mode: "sedang",
  scale: 1,
  align: "tengah",
  tabOrder: ["hari", "kalender", "buat"],
  hiddenTabs: [],
  miniClock: "waktu",
  lyricsOffset: 0,
  hotkey: "Control+Space",
  yieldFullscreen: false,
  hideInCaptures: false,
  lang: LANG,
  theme: "system",
}));
ipcMain.handle("prefs:set", (_e, isi) => ({
  mode: "sedang",
  scale: 1,
  align: "tengah",
  tabOrder: ["hari", "kalender", "buat"],
  hiddenTabs: [],
  miniClock: "waktu",
  lyricsOffset: 0,
  hotkey: "Control+Space",
  yieldFullscreen: false,
  hideInCaptures: false,
  lang: LANG,
  theme: "system",
  ...(isi || {}),
}));
ipcMain.on("pill:istirahat", () => {});
ipcMain.on("pill:sembunyi", () => {});
ipcMain.on("pill:capsule", () => {});
ipcMain.on("pill:hover", () => {});
ipcMain.on("pill:remind", () => {});
ipcMain.on("pill:open", () => {});
ipcMain.on("pill:quit", () => {});
ipcMain.handle("pill:view", (_e, nama) => ({ ok: true, h: { kalender: 275, agent: 190, meeting: 190, kontrol: 217, musik: 295 }[nama] || 275 }));
ipcMain.handle("pill:capsulebobot", () => ({ ok: true, w: 207 }));
ipcMain.handle("pill:sysinfo", () => ({
  wifiOn: true,
  ssid: "LockIn-WiFi",
  btOn: true,
  terang: 75,
  volume: 42,
  senyap: false,
  gelap: true,
  night: false,
  hemat: false,
}));
ipcMain.handle("pill:aksi", () => ({ ok: true }));
ipcMain.handle("pill:media", () => ({ ok: true }));
ipcMain.handle("media:now", () => ({ ada: true, judul: "Kami Belum Tentu", artis: ".Feast", posisi: 46, durasi: 233, status: "Playing" }));
ipcMain.handle("media:lirik", () => ({ baris: [{ t: 45.4, teks: "Tiang masih berdiri" }, { t: 48, teks: "Bendera makin tinggi" }] }));
ipcMain.handle("pill:task", () => ({ ok: true }));
ipcMain.handle("pill:meeting", (_e, _bytes, meta) => {
  const mode = meta && meta.mode === "online" ? "online" : "offline";
  return {
    id: "demo-meeting-01",
    meetingId: "demo-meeting-01",
    noteId: "note-demo",
    title: "Rapat 14 Nov 2026 09.10",
    sourceTitle: (meta && meta.sourceTitle) || (mode === "online" ? "Google Meet - Weekly Sync" : ""),
    mode,
    createdAt: new Date().toISOString(),
    duration: 18.4,
    audioUrl: "/api/file/meetings/demo-meeting-01.webm",
    summary: "## Ringkasan\nTim menyepakati demo direkam Minggu pagi dan finalisasi slide besok.",
    transcript: "Tim menyepakati demo direkam Minggu pagi. Besok jam sembilan kita review slide.",
    segments: [
      {
        id: 0,
        speaker: 0,
        start: 0.4,
        end: 4.8,
        text: "Tim menyepakati demo direkam Minggu pagi.",
        words: [
          { w: "Tim", s: 0.4, e: 0.9 },
          { w: "menyepakati", s: 0.95, e: 1.8 },
          { w: "demo", s: 1.85, e: 2.3 },
          { w: "direkam", s: 2.35, e: 3.1 },
          { w: "Minggu", s: 3.15, e: 3.9 },
          { w: "pagi.", s: 3.95, e: 4.8 },
        ],
      },
      {
        id: 1,
        speaker: 1,
        start: 5.2,
        end: 9.6,
        text: "Besok jam sembilan kita review slide.",
        words: [
          { w: "Besok", s: 5.2, e: 5.8 },
          { w: "jam", s: 5.85, e: 6.2 },
          { w: "sembilan", s: 6.25, e: 7.1 },
          { w: "kita", s: 7.15, e: 7.6 },
          { w: "review", s: 7.65, e: 8.4 },
          { w: "slide.", s: 8.45, e: 9.6 },
        ],
      },
    ],
    createdTasks: [
      { id: "t-demo-1", title: "Rekam demo video", quadrant: "Q1", dueDate: new Date(Date.now() + 86400e3).toISOString() },
    ],
    createdEvents: [
      { id: "e-demo-1", title: "Review slide WAICY", dueDate: new Date(Date.now() + 3600e3).toISOString() },
    ],
  };
});
ipcMain.handle("pill:notif", () => ({
  belum: 2,
  rows: [
    { id: "1", title: "Budi bergabung ke project", body: "Sekarang editor di \"LockIn\".", read: false, createdAt: new Date().toISOString() },
    { id: "2", title: "Kamu ditambahkan ke \"SmartRPL\"", body: "Peranmu: editor.", read: true, createdAt: new Date().toISOString() },
  ],
}));
ipcMain.handle("pill:create", () => ({ ok: true, title: "contoh" }));
ipcMain.handle("pill:ask", () => ({ transcript: "contoh", created: [] }));
ipcMain.handle("pill:toggle", (_e, v) => v);
ipcMain.handle("voice:add", () => ({ error: "mode tangkapan layar" }));
ipcMain.handle("gcal:status", () => ({
  enableNasional: true,
  enableInternasional: true,
  nasionalCount: 18,
  internasionalCount: 50,
  icsUrl: "",
  icsCount: 0,
  hasClientId: false,
  clientId: "",
  hasClientSecret: false,
  oauthConnected: false,
  oauthEmail: "",
}));
ipcMain.handle("gcal:save", () => ({ ok: true, status: { enableNasional: true, enableInternasional: true } }));
ipcMain.handle("gcal:login", () => ({ ok: false, error: "mode tangkapan layar" }));
ipcMain.handle("gcal:logout", () => ({ ok: true, status: { oauthConnected: false } }));
ipcMain.handle("gcal:sync", () => ({ ok: true, status: { enableNasional: true, enableInternasional: true } }));
ipcMain.handle("meeting:sources", () => [
  { id: "window:1:0", name: "Google Meet - Weekly Sync", kind: "window", thumbnail: "", icon: "" },
  { id: "screen:0:0", name: "Entire Screen", kind: "screen", thumbnail: "", icon: "" },
]);
ipcMain.handle("meeting:pick", () => ({ ok: true }));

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
  if (SIZE) await win.webContents.executeJavaScript(`document.body.classList.remove("mode-kecil","mode-sedang","mode-besar"); document.body.classList.add("mode-${SIZE}");`);
  await new Promise((r) => setTimeout(r, 250));
  if (OPEN && VIEW) {
    await win.webContents.executeJavaScript(`(() => {
      const v = ${JSON.stringify(VIEW)};
      const btn = document.querySelector('.nav .navi[data-nav="' + v + '"]');
      if (btn) btn.click();
      else if (typeof aktifView === "function") aktifView(v);
    })()`);
  }
  await win.webContents.executeJavaScript("document.body.getBoundingClientRect().width");
  await new Promise((r) => setTimeout(r, 700));
  win.webContents.invalidate();
  await win.webContents.executeJavaScript("new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)))");
  await new Promise((r) => setTimeout(r, 80));

  fs.mkdirSync(path.dirname(OUT), { recursive: true });
  const img = await win.webContents.capturePage();
  fs.writeFileSync(OUT, img.toPNG());

  // Ukuran asli elemen, langsung dari DOM (bukan tebakan dari piksel).
  const ukur = await win.webContents.executeJavaScript(`(() => {
    const i = document.getElementById('island').getBoundingClientRect();
    const p = document.querySelector('.panel').getBoundingClientRect();
    const c = document.querySelector('.cap').getBoundingClientRect();
    const act = document.querySelector('.nav .navi.on');
    return JSON.stringify({
      view: document.body.dataset.view || '',
      activeNav: act ? (act.dataset.nav || '') : '',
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
