const { app, BrowserWindow, globalShortcut, screen, ipcMain, session, desktopCapturer } = require("electron");
const path = require("path");
const fs = require("fs");
const { spawn, execFile } = require("child_process");
const { buatGcalManager } = require("./gcal");
const os = require("os");
const LOG = path.join(os.tmpdir(), "lockin-main.log");
const log = (m) => {
  try {
    fs.appendFileSync(LOG, new Date().toISOString() + " " + m + "\n");
  } catch {}
};
log("=== mulai (packaged=" + app.isPackaged + ") ===");

// ponytail: desktop ini memuat dev server Next yang sudah jalan di :3001.
// Nanti (potongan akhir) diubah jadi memuat build produksi + spawn server sendiri.
const IS_PROD = app.isPackaged;
const APP_URL = process.env.LOCKIN_URL || (IS_PROD ? "http://127.0.0.1:3001" : "http://localhost:3001");

// Di .exe: server Next (standalone) dijalankan sendiri, lalu dimatikan saat keluar.
let serverProc = null;
async function startServer() {
  if (!IS_PROD) return;
  const dir = path.join(process.resourcesPath, "app");
  serverProc = spawn(process.execPath, [path.join(dir, "server.js")], {
    cwd: dir,
    env: {
      ...process.env,
      PORT: "3001",
      HOSTNAME: "127.0.0.1",
      NODE_OPTIONS: "--dns-result-order=ipv4first",
      ELECTRON_RUN_AS_NODE: "1",
      // Kunci sesi per instalasi (paket tidak lagi membawa SESSION_SECRET)
      SESSION_SECRET: sessionSecret(),
      // Cache lokal (bukan DB) untuk island & kalender pill.
      LOCAL_CACHE_DIR: path.join(app.getPath("userData"), "data-cache"),
    },
    stdio: "ignore",
  });
  for (let i = 0; i < 120; i++) {
    try {
      const r = await fetch(APP_URL + "/login");
      if (r.ok) {
        console.log("SERVER siap");
        return;
      }
    } catch {}
    await new Promise((r) => setTimeout(r, 500));
  }
  console.log("SERVER tidak menjawab");
}

let mainWindow = null;
let pillWindow = null;
let expanded = false;
let lastToggle = 0;

// ---- Setelan pill (disimpan di %APPDATA%\LockIn\pill-prefs.json) ----
const PREFS_PATH = path.join(app.getPath("userData"), "pill-prefs.json");

// Panel lebar-pendek: bentuk yang dipakai ReyLand, tidak "menuhin layar".
const UKURAN = {
  kecil: [424, 248],
  sedang: [475, 275],
  besar: [562, 326],
};
const JENDELA_MARGIN = 40; // ruang bayangan + animasi

const PREFS_AWAL = {
  mode: "sedang",
  scale: 1,
  align: "tengah",       // kiri | tengah | kanan
  tabOrder: ["hari", "kalender", "buat"],
  hiddenTabs: [],
  hotkey: "Control+Space",
  yieldFullscreen: true, // sembunyi saat app lain fullscreen
  hideInCaptures: false, // jangan ikut terekam screenshot
  lyricsOffset: 0,       // geser lirik (detik)
  miniClock: "waktu",    // waktu | tanggal | mati
};

let prefs = { ...PREFS_AWAL };
try {
  prefs = { ...PREFS_AWAL, ...JSON.parse(fs.readFileSync(PREFS_PATH, "utf8")) };
} catch {}

function simpanPrefs() {
  try {
    fs.mkdirSync(path.dirname(PREFS_PATH), { recursive: true });
    fs.writeFileSync(PREFS_PATH, JSON.stringify(prefs, null, 2));
  } catch (e) {
    console.log("gagal simpan prefs: " + e.message);
  }
}

let viewAktif = "kalender";
let capsuleMode = "normal"; // normal(207x27) | idle(78x21) | musik(326x42) | rekam(326x42) | toast(295x53)

function ukuranJendela(nama) {
  const view = nama || viewAktif;
  const [wBase] = UKURAN[prefs.mode] || UKURAN.sedang;
  const rasio = { kecil: 0.892, sedang: 1, besar: 1.184 }[prefs.mode] || 1;
  const s = Math.min(1.5, Math.max(0.75, Number(prefs.scale) || 1));
  const hBase = Math.round(((typeof TINGGI !== "undefined" && TINGGI[view]) || 275) * rasio);
  return { w: Math.round(wBase * s) + JENDELA_MARGIN, h: Math.round(hBase * s) + JENDELA_MARGIN };
}

// Kotak yang boleh menangkap klik saat panel tertutup (kapsul lebih kecil dari jendela).
function kotakKapsul() {
  if (expanded) {
    const [wBase] = UKURAN[prefs.mode] || UKURAN.sedang;
    const rasio = { kecil: 0.892, sedang: 1, besar: 1.184 }[prefs.mode] || 1;
    const s = Math.min(1.5, Math.max(0.75, Number(prefs.scale) || 1));
    return [Math.round(wBase * s), Math.round(((TINGGI[viewAktif] || 275) * rasio) * s)];
  }
  if (capsuleMode === "musik" || capsuleMode === "rekam") return [326, 42];
  if (capsuleMode === "toast") return [295, 53];
  if (capsuleMode === "idle") return [78, 21];
  return [207, 27];
}

function posisiX(w) {
  const { width, x: ax } = screen.getPrimaryDisplay().workArea;
  if (prefs.align === "kiri") return ax + 16;
  if (prefs.align === "kanan") return ax + width - w - 16;
  return Math.round(ax + (width - w) / 2);
}

function terapkanPrefs() {
  if (!pillWindow) return;
  const { w, h } = ukuranJendela();
  pillWindow.setBounds({ x: posisiX(w), y: 0, width: w, height: h });
  try { pillWindow.setContentProtection(!!prefs.hideInCaptures); } catch {}
  pillWindow.webContents.send("pill:prefs", prefs);
}

// Kunci API dibaca dari .env yang sama dengan Next (tak pernah dikirim ke halaman).
function env(key) {
  try {
    const kandidat = [
      path.join(__dirname, "..", ".env"),
      path.join(process.resourcesPath || "", "app", ".env"),
    ];
    const isi = kandidat
      .map((f) => {
        try {
          return fs.readFileSync(f, "utf8");
        } catch {
          return null;
        }
      })
      .find(Boolean);
    if (!isi) return "";
    const t = isi;
    const m = t.match(new RegExp("^" + key + '="?([^"\\n]*)"?', "m"));
    return m ? m[1].trim() : "";
  } catch {
    return "";
  }
}

// SESSION_SECRET tidak lagi dikirim di paket. Dibuat acak sekali per instalasi
// dan disimpan di folder data pengguna (tak ikut ke pengguna lain).
function sessionSecret() {
  try {
    const f = path.join(app.getPath("userData"), "session.secret");
    if (fs.existsSync(f)) {
      const isi = fs.readFileSync(f, "utf8").trim();
      if (isi.length >= 32) return isi;
    }
    const baru = require("crypto").randomBytes(32).toString("hex");
    fs.mkdirSync(path.dirname(f), { recursive: true });
    fs.writeFileSync(f, baru, { mode: 0o600 });
    return baru;
  } catch {
    return "";
  }
}

async function cookieHeader() {
  const list = await session.defaultSession.cookies.get({ url: APP_URL });
  return list.map((c) => `${c.name}=${c.value}`).join("; ");
}

async function transcribe(buf) {
  const key = env("DEEPGRAM_API_KEY") || env("NEXT_PUBLIC_DEEPGRAM_API_KEY");
  if (!key) throw new Error("kunci Deepgram kosong di .env");
  const r = await fetch(
    "https://api.deepgram.com/v1/listen?model=nova-3&language=id&smart_format=true&punctuate=true",
    { method: "POST", headers: { Authorization: "Token " + key, "Content-Type": "audio/webm" }, body: buf }
  );
  if (!r.ok) throw new Error("Deepgram " + r.status);
  const j = await r.json();
  return j?.results?.channels?.[0]?.alternatives?.[0]?.transcript || "";
}


// Jendela LockIn tak boleh membuka tab baru atau pindah ke situs lain.
// (Kalau ada tautan asing dirender, ini yang menahan.)
function pasangPenjaga(win) {
  try {
    win.webContents.setWindowOpenHandler(() => ({ action: "deny" }));
    win.webContents.on("will-navigate", (e, url) => {
      const boleh = url.startsWith(APP_URL) || url.startsWith("file://");
      if (!boleh) e.preventDefault();
    });
  } catch {}
}

// ==================== GOOGLE CALENDAR (libur RI/internasional, .ics, OAuth 2-arah) ====================
let gcal = null;
function getGcal() {
  if (!gcal) {
    gcal = buatGcalManager({
      userDataDir: app.getPath("userData"),
      envGetter: (k) => process.env[k] || env(k) || "",
    });
  }
  return gcal;
}

// ==================== DAEMON POWERSHELL MENETAP (satu proses, tanpa spawn berulang) ====================
let daemonProc = null;
let daemonSeq = 1;
let daemonBuf = "";
const daemonPending = new Map();

function startDaemon() {
  if (daemonProc) return;
  const skrip = path.join(__dirname, "daemon.ps1");
  if (!fs.existsSync(skrip)) { console.log("DAEMON tidak ada: " + skrip); return; }
  daemonProc = spawn("powershell.exe",
    ["-NoProfile", "-ExecutionPolicy", "Bypass", "-File", skrip],
    { windowsHide: true, stdio: ["pipe", "pipe", "ignore"] });
  daemonProc.stdout.setEncoding("utf8");
  daemonProc.stdout.on("data", (chunk) => {
    daemonBuf += chunk;
    let idx;
    while ((idx = daemonBuf.indexOf("\n")) >= 0) {
      const line = daemonBuf.slice(0, idx).trim();
      daemonBuf = daemonBuf.slice(idx + 1);
      if (!line) continue;
      try {
        const msg = JSON.parse(line);
        if (msg.id && daemonPending.has(msg.id)) {
          const { resolve, timer } = daemonPending.get(msg.id);
          clearTimeout(timer);
          daemonPending.delete(msg.id);
          resolve(msg.data);
        }
      } catch {}
    }
  });
  daemonProc.on("exit", () => {
    daemonProc = null;
    for (const [, v] of daemonPending) { clearTimeout(v.timer); v.resolve(null); }
    daemonPending.clear();
    if (!app.isQuitting) setTimeout(startDaemon, 1200);
  });
  console.log("DAEMON mulai");
}

function callDaemon(payload, timeoutMs = 4500) {
  startDaemon();
  return new Promise((resolve) => {
    if (!daemonProc || !daemonProc.stdin.writable) return resolve(null);
    const id = daemonSeq++;
    const timer = setTimeout(() => { daemonPending.delete(id); resolve(null); }, timeoutMs);
    daemonPending.set(id, { resolve, timer });
    try {
      daemonProc.stdin.write(JSON.stringify({ id, ...payload }) + "\n");
    } catch {
      clearTimeout(timer);
      daemonPending.delete(id);
      resolve(null);
    }
  });
}

function createPill() {
  const { w, h } = ukuranJendela();
  pillWindow = new BrowserWindow({
    width: w,
    height: h,
    x: posisiX(w),
    y: 0,
    frame: false,
    transparent: true,
    resizable: false,
    movable: false,
    skipTaskbar: true,
    alwaysOnTop: true,
    hasShadow: false,
    focusable: true,
    webPreferences: {
      preload: path.join(__dirname, "preload.js"),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
    },
  });

  pasangPenjaga(pillWindow);

  // Jendela lebih lebar dari pulau. JANGAN pakai { forward: true }: itu memasang
  // hook mouse global di Windows dan membuat kursor patah-patah. Cukup polling ringan.
  pillWindow.setIgnoreMouseEvents(true);

  // Jangan pernah hilang di belakang jendela lain.
  pillWindow.setAlwaysOnTop(true, "screen-saver");
  pillWindow.setVisibleOnAllWorkspaces(true, { visibleOnFullScreen: true });
  // Kaca asli kalau Windows 11 (acrylic); di Windows 10 diabaikan dan CSS yang bekerja.
  // Windows 11 build >= 22000: acrylic native. Di Windows 10 efek ini melukis
  // kotak abu-abu di seluruh jendela (transparansi hilang) -> jangan dipanggil.
  try {
    const build = Number((require("os").release().split(".")[2] || "0"));
    if (build >= 22000) pillWindow.setBackgroundMaterial("acrylic");
  } catch {}
  pillWindow.loadFile(path.join(__dirname, "pill.html"));

  pillWindow.on("closed", () => { pillWindow = null; });
  if (!global.__lockinKursor) {
    global.__lockinKursor = setInterval(cekKursorRingan, 75);
  }
  // Kalau renderer mati (crash), jendela dibuat ulang supaya pulau tak hilang diam-diam.
  pillWindow.webContents.on("render-process-gone", (_e, d) => {
    console.log("PILL renderer gone: " + JSON.stringify(d));
    try { pillWindow.destroy(); } catch {}
    pillWindow = null;
    setTimeout(() => { if (!pillWindow) createPill(); }, 800);
  });
  // Kalau halaman sempat dimuat ulang, status buka/tutup dikirim lagi.
  pillWindow.webContents.on("did-finish-load", () => {
    pillWindow.webContents.send("pill:state", expanded);
    pillWindow.webContents.send("pill:prefs", prefs);
  });
  try { pillWindow.setContentProtection(!!prefs.hideInCaptures); } catch {}
}

// Ukuran pulau diatur CSS; main process cuma menyimpan status buka/tutup.
function setExpanded(next) {
  expanded = next;
  if (!pillWindow) return;
  pillWindow.webContents.send("pill:state", next);
}

function showMain(route = "/dashboard") {
  if (mainWindow) {
    mainWindow.show();
    mainWindow.focus();
    mainWindow.loadURL(APP_URL + route);
    return;
  }
  mainWindow = new BrowserWindow({
    width: 1280,
    height: 860,
    minWidth: 900,
    minHeight: 600,
    backgroundColor: "#0b0b0f",
    autoHideMenuBar: true,
    webPreferences: {
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
    },
  });
  pasangPenjaga(mainWindow);
  mainWindow.loadURL(APP_URL + route).catch((e) => log("loadURL gagal: " + e.message));
  mainWindow.webContents.on("did-fail-load", (_e, code, desc) => log("did-fail-load " + code + " " + desc));
  mainWindow.webContents.on("did-finish-load", () => log("main selesai memuat"));
  mainWindow.on("closed", () => log("main ditutup"));
  log("main window dibuat " + mainWindow.getBounds().width + "x" + mainWindow.getBounds().height);
  mainWindow.on("closed", () => { mainWindow = null; });
}

// Cegah app terbuka dua kali (bisa bikin jendela dengan sesi/user berbeda).
const kunciSatuApp = app.requestSingleInstanceLock();
if (!kunciSatuApp) {
  console.log("APP sudah jalan — instance kedua ditutup");
  app.quit();
} else {
  app.on("second-instance", () => {
    if (mainWindow) {
      if (mainWindow.isMinimized()) mainWindow.restore();
      mainWindow.show();
      mainWindow.focus();
    } else {
      showMain("/dashboard");
    }
    if (pillWindow) pillWindow.show();
  });
}

// Hotkey bisa diganti pengguna; yang lama dilepas dulu.
let hotkeyAktif = null;
function daftarkanHotkey(combo) {
  if (hotkeyAktif) {
    try { globalShortcut.unregister(hotkeyAktif); } catch {}
    hotkeyAktif = null;
  }
  const dipakai = combo || "Control+Space";
  const ok = globalShortcut.register(dipakai, () => {
    if (!pillWindow) return createPill();
    const now = Date.now();
    if (now - lastToggle < 700) return;
    lastToggle = now;
    pillWindow.show();
    setExpanded(!expanded);
  });
  if (ok) {
    hotkeyAktif = dipakai;
  } else if (dipakai !== "Control+Space") {
    // Kombinasi baru ditolak sistem (dipakai app lain) — jangan biarkan pill tanpa hotkey.
    console.log("HOTKEY " + dipakai + " gagal, kembali ke Control+Space");
    const balik = globalShortcut.register("Control+Space", () => {
      if (!pillWindow) return createPill();
      const now = Date.now();
      if (now - lastToggle < 700) return;
      lastToggle = now;
      pillWindow.show();
      setExpanded(!expanded);
    });
    if (balik) {
      hotkeyAktif = "Control+Space";
      prefs.hotkey = "Control+Space";
      simpanPrefs();
      if (pillWindow) pillWindow.webContents.send("pill:prefs", prefs);
    }
  }
  console.log("HOTKEY " + dipakai + " = " + ok + " (aktif: " + hotkeyAktif + ")");
  return ok;
}

// "Sembunyi saat app lain fullscreen": baca jendela terdepan tiap 5 detik.
let disembunyikanFullscreen = false;
function cekFullscreen() {
  if (!prefs.yieldFullscreen || !pillWindow) return;
  execFile(
    "powershell.exe",
    ["-NoProfile", "-ExecutionPolicy", "Bypass", "-File", path.join(__dirname, "foreground.ps1")],
    { timeout: 6000, windowsHide: true },
    (err, stdout) => {
      if (err && !stdout) return;
      let info = null;
      try { info = JSON.parse(String(stdout).trim().split("\n").pop()); } catch { return; }
      const layar = screen.getPrimaryDisplay().bounds;
      const penuh = info.w >= layar.width - 4 && info.h >= layar.height - 4;
      const milikKita = info.pid === process.pid;
      if (penuh && !milikKita && !disembunyikanFullscreen) {
        disembunyikanFullscreen = true;
        pillWindow.hide();
        console.log("PILL disembunyikan (fullscreen)");
      } else if ((!penuh || milikKita) && disembunyikanFullscreen) {
        disembunyikanFullscreen = false;
        pillWindow.show();
        console.log("PILL muncul lagi");
      }
    }
  );
}
setInterval(cekFullscreen, 5000);

app.whenReady().then(async () => {
  startDaemon();
  try { getGcal(); } catch (e) { console.log("GCAL init gagal: " + e.message); }
  await startServer();
  // Server Action punya ID yang berubah tiap build. Cache lama = tombol diam
  // ("Memeriksa...") karena JS lama memanggil aksi yang sudah tidak ada.
  try {
    await session.defaultSession.clearCache();
    await session.defaultSession.clearStorageData({ storages: ["cachestorage", "serviceworkers"] });
    console.log("CACHE dibersihkan");
  } catch (e) {
    console.log("CACHE gagal dibersihkan: " + e.message);
  }
  setTimeout(cekPillAktif, 4000);
  // Pill butuh mikrofon; izin lain tetap ditolak.
  const ORIGIN_KITA = ["http://127.0.0.1:3001", "file://"];
  session.defaultSession.setPermissionRequestHandler((wc, permission, cb) => {
    let origin = "";
    try { origin = new URL(wc.getURL()).origin; } catch {}
    const dariKita = ORIGIN_KITA.some((o) => wc.getURL().startsWith(o)) || origin === "null";
    if (!dariKita) return cb(false);
    cb(permission === "media" || permission === "audioCapture" || permission === "display-capture");
  });

  // Share screen / rekam layar: tanpa ini getDisplayMedia gagal di Electron.
  session.defaultSession.setDisplayMediaRequestHandler(
    async (_req, cb) => {
      // Pemilih milik Windows: user menentukan layar/jendela sendiri.
      cb({ useSystemPicker: true });
    },
    { useSystemPicker: false },
  );

  // Jendela app dibuka dulu, pill muncul setelahnya (lebih jelas saat start).
  setTimeout(() => {
    console.log("BUKA jendela app");
    showMain("/dashboard");
  }, 600);
  setTimeout(() => {
    if (!pillWindow) {
      console.log("BUKA pill");
      createPill();
    }
  }, 2600);

  const okToggle = daftarkanHotkey(prefs.hotkey);

  // Ctrl+Shift+L dipakai program lain di laptop ini (register gagal), coba berurutan.
  let okMain = false;
  for (const combo of ["Control+Alt+L", "Control+Alt+Space", "Control+Shift+K"]) {
    okMain = globalShortcut.register(combo, () => showMain());
    if (okMain) { console.log("LOCKIN_HOTKEY_APP=" + combo); break; }
  }

  console.log("LOCKIN_DESKTOP_READY pill=" + !!pillWindow + " toggle=" + okToggle + " app=" + okMain);
});

ipcMain.handle("pill:toggle", (_e, next) => {
  console.log("TOGGLE klik -> " + next);
  setExpanded(typeof next === "boolean" ? next : !expanded);
  return expanded;
});

// Halaman memberi tahu kapan kursor di atas pulau: di luar itu klik menembus jendela.
let hovering = false;
ipcMain.on("pill:hover", (_e, over) => {
  hovering = !!over;
  if (!pillWindow) return;
  pillWindow.setIgnoreMouseEvents(!hovering, { forward: true });
});

// Pengingat: pulau membuka diri 8 detik. Kalau kursor di atasnya, biarkan terbuka.
ipcMain.on("pill:remind", () => {
  if (!pillWindow || expanded) return;
  console.log("PILL remind");
  setExpanded(true);
  setTimeout(() => { if (!hovering) setExpanded(false); }, 8000);
});

// Bicara -> teks -> simpan ke DB lewat API Next. Cookie sesi disuntik dari sini
// karena halaman pill berjalan di file:// dan tak punya cookie localhost.
ipcMain.handle("voice:add", async (_e, bytes) => {
  try {
    const buf = Buffer.from(bytes);
    console.log("VOICE bytes=" + buf.length);
    if (buf.length < 1000) return { error: "rekaman terlalu pendek (" + buf.length + " byte)" };

    const transcript = (await transcribe(buf)).trim();
    console.log("VOICE transcript=" + JSON.stringify(transcript));
    if (!transcript) {
      // Simpan rekaman terakhir supaya bisa diperiksa: suara kosong atau mic salah perangkat.
      try { fs.writeFileSync(path.join(app.getPath("temp"), "lockin-last.webm"), buf); console.log("VOICE dump=" + path.join(app.getPath("temp"), "lockin-last.webm")); } catch {}
      return { error: "tak ada suara terdeteksi (" + Math.round(buf.length / 1024) + " KB)" };
    }

    const ck = await cookieHeader();
    console.log("VOICE cookie=" + (ck ? ck.split(";")[0].split("=")[0] : "KOSONG"));

    const r = await fetch(APP_URL + "/api/quick-add", {
      method: "POST",
      headers: { "Content-Type": "application/json", Cookie: ck },
      body: JSON.stringify({ transcript }),
    });
    const data = await r.json();
    console.log("VOICE quick-add status=" + r.status + " body=" + JSON.stringify(data).slice(0, 200));
    if (!r.ok) return { error: data?.error || "gagal simpan (" + r.status + ")", transcript };
    return { transcript, message: data.message, created: data.created || [] };
  } catch (e) {
    console.log("VOICE ERROR " + String((e && e.stack) || e).slice(0, 400));
    return { error: String((e && e.message) || e) };
  }
});

ipcMain.on("pill:open", (_e, route) => {
  // Dulu route bebas: "@evil.com" bisa memindahkan host jendela utama.
  const aman = typeof route === "string" && /^\/[a-z0-9\/_-]*$/i.test(route) ? route : "/dashboard";
  showMain(aman);
});
// Tutup pill = sembunyikan saja. App tetap hidup (musik/rapat/notif lanjut).
// Tombol media Windows: 179 play/pause, 176 next, 177 prev.
ipcMain.handle("pill:media", async (_e, aksi, nilai) => {
  const d = await callDaemon({ op: "mediaCtl", aksi, nilai }, 2500);
  if (d && d.ok) return d;
  const kode = { play: 179, pause: 179, next: 176, prev: 177 }[String(aksi)];
  if (!kode) return { ok: false };
  try {
    await new Promise((res, rej) =>
      execFile(
        "powershell.exe",
        ["-NoProfile", "-Command", `(New-Object -ComObject WScript.Shell).SendKeys([char]${kode})`],
        { windowsHide: true, timeout: 4000 },
        (err) => (err ? rej(err) : res(null))
      )
    );
    return { ok: true };
  } catch {
    return { ok: false };
  }
});


// ==================== HOVER TANPA HOOK MOUSE GLOBAL ====================
let ignoreNow = true;
let hoverOpenTimer = null;

function setIgnoreSafe(ignore) {
  if (!pillWindow || pillWindow.isDestroyed() || ignore === ignoreNow) return;
  ignoreNow = ignore;
  pillWindow.setIgnoreMouseEvents(ignore);
}

function cekKursorRingan() {
  if (!pillWindow || pillWindow.isDestroyed() || !pillWindow.isVisible()) return;
  const pt = screen.getCursorScreenPoint();
  const b = pillWindow.getBounds();
  const [iw, ih] = kotakKapsul();
  const left = b.x + Math.round((b.width - iw) / 2);
  const top = b.y + 4;
  const diDalam = pt.x >= left - 4 && pt.x <= left + iw + 4 && pt.y >= top - 4 && pt.y <= top + ih + 6;
  setIgnoreSafe(!diDalam);

  if (diDalam && !expanded) {
    if (capsuleMode === "idle" && pillWindow) pillWindow.webContents.send("pill:wake");
    if (!hoverOpenTimer) {
      hoverOpenTimer = setTimeout(() => {
        hoverOpenTimer = null;
        setExpanded(true);
      }, 400);
    }
  } else if (!diDalam && hoverOpenTimer) {
    clearTimeout(hoverOpenTimer);
    hoverOpenTimer = null;
  }
}

ipcMain.on("pill:capsule", (_e, mode) => { capsuleMode = String(mode || "normal"); });

ipcMain.handle("pill:sysinfo", async () => {
  const d = await callDaemon({ op: "sysinfo" }, 3000);
  return d || {};
});

// Padding kapsul mengubah ukuran jendela agar bayangan tak terpotong.
const KAPSUL_W = { idle: 78, normal: 207, musik: 326, rekam: 326, toast: 295 };
ipcMain.handle("pill:capsulebobot", (_e, mode) => ({ ok: true, w: KAPSUL_W[mode] || 207 }));

// ---------- ukuran jendela per tampilan (desain Figma) ----------
const TINGGI = { kalender: 275, agent: 190, meeting: 190, kontrol: 217, musik: 295 };
ipcMain.handle("pill:view", (_e, nama) => {
  viewAktif = TINGGI[nama] ? nama : "kalender";
  const { w, h } = ukuranJendela(viewAktif);
  if (pillWindow) pillWindow.setBounds({ x: posisiX(w), y: 0, width: w, height: h });
  return { ok: true, h };
});

// ---------- aksi sistem dari panel Kontrol ----------
ipcMain.handle("pill:aksi", async (_e, aksi, nilai) => {
  if (aksi !== "settings") {
    const d = await callDaemon({ op: aksi, nilai }, 4500);
    if (d && typeof d === "object" && d.ok) return d;
  }
  const pw = (skrip) =>
    new Promise((res, rej) =>
      execFile("powershell.exe", ["-NoProfile", "-Command", skrip], { windowsHide: true, timeout: 8000 },
        (err, stdout) => (err ? rej(err) : res(String(stdout || "").trim())))
    );

  try {
    if (aksi === "kunci") {
      await pw("rundll32.exe user32.dll,LockWorkStation");
      return { ok: true };
    }

    if (aksi === "wifi" || aksi === "bt") {
      // Radio API Windows. Kalau driver menolak, klien akan membuka Settings.
      const jenis = aksi === "wifi" ? 1 : 2; // RadioKind: 1=WiFi, 2=Bluetooth
      const on = nilai === "1";
      const skrip = `
Add-Type -AssemblyName System.Runtime.WindowsRuntime
[Windows.Devices.Radios.Radio, Windows.Foundation, ContentType = WindowsRuntime] | Out-Null
$asTask = ([System.WindowsRuntimeSystemExtensions].GetMethods() | Where-Object {
  $_.Name -eq 'AsTask' -and $_.GetParameters().Count -eq 1 -and $_.GetParameters()[0].ParameterType.Name -eq 'IAsyncOperation' + [char]96 + '1' })[0]
function Await($op, $t) { $task = $asTask.MakeGenericMethod($t).Invoke($null, @($op)); $task.Wait(6000) | Out-Null; $task.Result }
$akses = Await ([Windows.Devices.Radios.Radio]::RequestAccessAsync()) ([Windows.Devices.Radios.RadioAccessStatus])
if ($akses -ne 'Allowed') { Write-Output 'DENIED'; exit }
$radios = Await ([Windows.Devices.Radios.Radio]::GetRadiosAsync()) ([System.Collections.Generic.IReadOnlyList[Windows.Devices.Radios.Radio]])
$r = $radios | Where-Object { $_.Kind -eq ${jenis} } | Select-Object -First 1
if (-not $r) { Write-Output 'NONE'; exit }
$target = if (${on ? "$true" : "$false"}) { 'On' } else { 'Off' }
Await ($r.SetStateAsync($target)) ([Windows.Devices.Radios.RadioAccessStatus]) | Out-Null
Write-Output 'OK'`;
      const hasil = await pw(skrip);
      return { ok: /OK/.test(hasil), alasan: hasil || "gagal" };
    }

    if (aksi === "terang") {
      const persen = Math.max(0, Math.min(100, Number(nilai) || 0));
      await pw(`(Get-CimInstance -Namespace root/WMI -ClassName WmiMonitorBrightnessMethods).WmiSetBrightness(1,${persen})`);
      return { ok: true };
    }

    if (aksi === "volume") {
      // 174 turun, 175 naik — satu langkah per panggilan.
      const tombol = Number(nilai) > 0 ? 175 : 174;
      await pw(`(New-Object -ComObject WScript.Shell).SendKeys([char]${tombol})`);
      return { ok: true };
    }

    if (aksi === "settings") {
      const { shell } = require("electron");
      const izin = ["ms-settings:network-wifi", "ms-settings:bluetooth", "ms-settings:batterysaver",
        "ms-settings:nightlight", "ms-settings:display", "ms-settings:notifications"];
      const url = izin.includes(String(nilai)) ? String(nilai) : "ms-settings:";
      await shell.openExternal(url);
      return { ok: true };
    }

    return { ok: false, alasan: "aksi tidak dikenal" };
  } catch (e) {
    return { ok: false, alasan: String(e && e.message ? e.message : e).slice(0, 120) };
  }
});

ipcMain.on("pill:sembunyi", () => {
  if (pillWindow) pillWindow.hide();
});

// Keluar dari aplikasi: sengaja terpisah, harus ditekan di dalam pill.
ipcMain.on("pill:quit", () => {
  app.isQuitting = true;
  app.quit();
});

// Data untuk pulau: jadwal hari ini, tugas mendekat, yang telat.
ipcMain.handle("island:data", async () => {
  try {
    const r = await fetch(APP_URL + "/api/island", {
      headers: { Cookie: await cookieHeader() },
      cache: "no-store",
    });
    if (!r.ok) return { error: "belum login (" + r.status + ")" };
    const data = await r.json();
    try {
      const hariIni = String(data?.now || new Date().toISOString()).slice(0, 10);
      const g = await getGcal().ambilDataBulanGabungan(hariIni.slice(0, 7), false);
      const gh = (g.petaHari && g.petaHari[hariIni]) || { acara: [], libur: [] };
      data.todayEvents = [...(data.todayEvents || []), ...(gh.acara || [])];
      data.todayHolidays = gh.libur || [];
      data.gcal = getGcal().statusRingkas();
    } catch {}
    return data;
  } catch (e) {
    return { error: String((e && e.message) || e) };
  }
});


// ---- API pill: semua permintaan menyuntikkan cookie sesi dari main ----
async function apiJalan(pathUrl, opts = {}) {
  const r = await fetch(APP_URL + pathUrl, {
    ...opts,
    headers: { "Content-Type": "application/json", Cookie: await cookieHeader(), ...(opts.headers || {}) },
    cache: "no-store",
  });
  const data = await r.json().catch(() => ({}));
  return { ok: r.ok, status: r.status, data };
}

ipcMain.handle("pill:create", async (_e, isi) => {
  try {
    const r = await apiJalan("/api/pill/create", { method: "POST", body: JSON.stringify(isi) });
    if (r.ok) {
      try {
        const when = isi?.when || isi?.at;
        if (when) getGcal().tambahEventKeOAuth({ title: isi?.title, when: String(when) }).catch(() => {});
      } catch {}
    }
    return r.ok ? { ok: true, ...r.data } : { error: r.data?.error || "gagal (" + r.status + ")" };
  } catch (e) {
    return { error: String((e && e.message) || e) };
  }
});

ipcMain.handle("pill:ask", async (_e, teks) => {
  try {
    const r = await apiJalan("/api/quick-add", { method: "POST", body: JSON.stringify({ transcript: String(teks || "") }) });
    return r.ok ? { transcript: teks, ...r.data } : { error: r.data?.error || "gagal (" + r.status + ")" };
  } catch (e) {
    return { error: String((e && e.message) || e) };
  }
});

ipcMain.handle("pill:notif", async (_e, tandai) => {
  try {
    if (tandai) {
      await apiJalan("/api/pill/notif", { method: "POST", body: "{}" });
    }
    const r = await apiJalan("/api/pill/notif");
    return r.ok ? r.data : { error: r.data?.error || "gagal (" + r.status + ")" };
  } catch (e) {
    return { error: String((e && e.message) || e) };
  }
});

ipcMain.handle("pill:task", async (_e, isi) => {
  try {
    const { id, hapus, selesai } = isi || {};
    if (!id) return { error: "id kosong" };
    const r = hapus
      ? await apiJalan("/api/pill/task?id=" + encodeURIComponent(id), { method: "DELETE" })
      : await apiJalan("/api/pill/task", { method: "PATCH", body: JSON.stringify({ id, status: selesai ? "DONE" : "TODO" }) });
    return r.ok ? { ok: true } : { error: r.data?.error || "gagal (" + r.status + ")" };
  } catch (e) {
    return { error: String((e && e.message) || e) };
  }
});

ipcMain.handle("pill:meeting", async (_e, data) => {
  try {
    const buf = Buffer.from(data);
    if (buf.length < 4000) return { error: "rekaman terlalu pendek" };
    const transcript = await transcribe(buf);
    if (!transcript || transcript.trim().length < 15) return { error: "suara tidak terbaca, coba lagi" };
    const r = await apiJalan("/api/meeting", { method: "POST", body: JSON.stringify({ transcript }) });
    return r.ok ? r.data : { error: r.data?.error || "gagal (" + r.status + ")" };
  } catch (e) {
    return { error: String((e && e.message) || e) };
  }
});

ipcMain.handle("pill:month", async (_e, ym) => {
  try {
    const r = await apiJalan("/api/pill/month?ym=" + encodeURIComponent(ym || ""));
    if (!r.ok) return { error: r.data?.error || "gagal (" + r.status + ")" };
    const data = r.data || {};
    try {
      const target = data.ym || ym || new Date().toISOString().slice(0, 7);
      const g = await getGcal().ambilDataBulanGabungan(target, false);
      data.hari = data.hari || {};
      for (const [tgl, obj] of Object.entries(g.petaHari || {})) {
        const ada = data.hari[tgl] || { tugas: [], acara: [] };
        data.hari[tgl] = {
          tugas: ada.tugas || [],
          acara: [...(ada.acara || []), ...(obj.acara || [])],
          libur: obj.libur || [],
        };
      }
      data.semuaLibur = g.semuaLibur || [];
      data.gcal = getGcal().statusRingkas();
    } catch {}
    return data;
  } catch (e) {
    return { error: String((e && e.message) || e) };
  }
});

// Setelan "tampilkan pill" dari halaman Setting: dipantau ringan.
let pillAktifCache = true;
async function cekPillAktif() {
  try {
    const r = await apiJalan("/api/prefs");
    if (!r.ok || typeof r.data?.pillAktif !== "boolean") return;
    const mau = r.data.pillAktif;
    if (mau === pillAktifCache) return;
    pillAktifCache = mau;
    console.log("SETELAN pillAktif ->", mau);
    if (!mau) {
      if (pillWindow) pillWindow.hide();
    } else if (pillWindow) {
      pillWindow.show();
    } else {
      createPill();
    }
  } catch {}
}
setInterval(cekPillAktif, 20000);

// Notifikasi baru → kartu toast di pill (tanpa membuka panel).
let notifBelumTerakhir = -1;
setInterval(async () => {
  try {
    const r = await apiJalan("/api/pill/notif");
    if (!r.ok) return;
    const belum = Number(r.data?.belum || 0);
    if (notifBelumTerakhir >= 0 && belum > notifBelumTerakhir && pillWindow && !expanded) {
      const row = (r.data?.rows || [])[0];
      if (row) pillWindow.webContents.send("pill:toast", row);
    }
    notifBelumTerakhir = belum;
  } catch {}
}, 45000);


// ---- Musik: lagu yang sedang diputar di Windows (YouTube Music, Spotify, dll) ----
function bacaMediaSekarang() {
  return new Promise((resolve) => {
    execFile(
      "powershell.exe",
      ["-NoProfile", "-ExecutionPolicy", "Bypass", "-File", path.join(__dirname, "media.ps1")],
      { timeout: 8000, windowsHide: true },
      (err, stdout) => {
        if (err && !stdout) return resolve({ ada: false });
        try {
          resolve(JSON.parse(String(stdout).trim().split("\n").pop()));
        } catch {
          resolve({ ada: false });
        }
      }
    );
  });
}

let cachedTrackKey = "";
let cachedSampul = "";

ipcMain.handle("media:now", async () => {
  try {
    const m = await callDaemon({ op: "media" }, 2500);
    if (m && m.ada) {
      if (m.trackKey !== cachedTrackKey) {
        cachedTrackKey = m.trackKey || "";
        cachedSampul = m.sampul || "";
      }
      return { ...m, sampul: m.sampul || cachedSampul };
    }
    if (m && m.ada === false) return { ada: false };
    return await bacaMediaSekarang();
  } catch {
    return { ada: false };
  }
});

// ==================== PENCARIAN LIRIK PINTAR (LRCLIB get + search) ====================
const cacheLirik = new Map();

function bersihkanJudul(s) {
  return String(s || "")
    .replace(/\[[^\]]*(official|lyric|video|audio|mv|visualizer|hd|4k|hq|live)[^\]]*\]/gi, "")
    .replace(/\([^)]*(official|lyric|video|audio|mv|visualizer|hd|4k|hq|feat\.?|ft\.?)[^)]*\)/gi, "")
    .replace(/\s*\|\s*.*$/g, "")
    .replace(/\s+-\s+(official\s+)?(music\s+|lyric\s+)?video.*$/gi, "")
    .replace(/\s+(feat\.?|ft\.?)\s+.*$/gi, "")
    .replace(/\s{2,}/g, " ").trim();
}
function bersihkanArtis(s) {
  return String(s || "").replace(/\s*-\s*Topic$/i, "").replace(/VEVO$/i, "")
    .replace(/\s*(,|&| x | feat\.?| ft\.?).*$/i, "").replace(/^\./, "").trim();
}
function normKata(s) {
  return String(s || "").normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase()
    .replace(/[^a-z0-9\s]/g, " ").replace(/\s+/g, " ").trim();
}
function uraiLrc(lrc) {
  const hasil = [];
  const baris = String(lrc || "").split(/\r?\n/);
  const tagRe = /\[(\d{1,2}):(\d{2})(?:\.(\d{1,3}))?\]/g;
  for (const b of baris) {
    const line = b.trim();
    if (!line) continue;
    tagRe.lastIndex = 0;
    const waktu = [];
    let m;
    while ((m = tagRe.exec(line)) !== null) {
      waktu.push(Number(m[1]) * 60 + Number(m[2]) + (m[3] ? Number(m[3].padEnd(3, "0")) / 1000 : 0));
    }
    if (!waktu.length) continue;
    const teks = line.replace(/\[[^\]]*\]/g, "").trim();
    if (!teks) continue;
    if (/^(lirik oleh|lyrics by|synced by|www\.|http)/i.test(teks)) continue;
    for (const w of waktu) hasil.push({ t: w, teks });
  }
  hasil.sort((a, b) => a.t - b.t);
  return hasil;
}

ipcMain.handle("media:lirik", async (_e, isi) => {
  const rawJudul = String(isi?.judul || "").trim();
  const rawArtis = String(isi?.artis || "").trim();
  const durasi = Number(isi?.durasi) || 0;
  if (!rawJudul) return { baris: [], polos: "" };

  const kunci = `${rawArtis}|${rawJudul}|${Math.round(durasi)}`;
  if (cacheLirik.has(kunci)) return cacheLirik.get(kunci);

  let judulBersih = bersihkanJudul(rawJudul);
  let artisBersih = bersihkanArtis(rawArtis);
  if (judulBersih.includes(" - ")) {
    const bagian = judulBersih.split(" - ").map((x) => x.trim()).filter(Boolean);
    if (bagian.length >= 2) {
      if (!artisBersih || normKata(rawArtis).includes(normKata(bagian[0])) || rawArtis.endsWith("Official")) {
        artisBersih = bersihkanArtis(bagian[0]);
      }
      judulBersih = bersihkanJudul(bagian.slice(1).join(" - "));
    }
  }

  const simpan = (item) => {
    const out = { baris: item ? uraiLrc(item.syncedLyrics) : [], polos: (item && item.plainLyrics) || "" };
    cacheLirik.set(kunci, out);
    return out;
  };

  try {
    if (artisBersih && judulBersih) {
      const p1 = new URLSearchParams({ artist_name: rawArtis, track_name: judulBersih });
      if (durasi > 15) p1.set("duration", String(Math.round(durasi)));
      const r1 = await fetch("https://lrclib.net/api/get?" + p1.toString(), { signal: AbortSignal.timeout(5000) }).catch(() => null);
      if (r1 && r1.ok) {
        const j1 = await r1.json();
        if (j1 && j1.syncedLyrics) return simpan(j1);
      }
    }
    const targetJ = normKata(judulBersih);
    const targetA = normKata(artisBersih || rawArtis);
    for (const q of [`${judulBersih} ${artisBersih}`.trim(), judulBersih].filter((v, i, a) => v && a.indexOf(v) === i)) {
      const rs = await fetch("https://lrclib.net/api/search?q=" + encodeURIComponent(q), { signal: AbortSignal.timeout(6000) }).catch(() => null);
      if (!rs || !rs.ok) continue;
      const daftar = await rs.json();
      if (!Array.isArray(daftar) || !daftar.length) continue;
      let terbaik = null, skorMax = -999;
      for (const it of daftar) {
        let skor = 0;
        const itJ = normKata(it.trackName), itA = normKata(it.artistName);
        if (it.syncedLyrics) skor += 55; else if (it.plainLyrics) skor += 12;
        if (itJ === targetJ) skor += 40;
        else if (itJ.includes(targetJ) || targetJ.includes(itJ)) skor += 22;
        if (targetA) {
          if (itA === targetA || itA.includes(targetA) || targetA.includes(itA)) skor += 30;
          else skor -= 12;
        }
        if (durasi > 15 && it.duration > 0) {
          const sel = Math.abs(it.duration - durasi);
          if (sel <= 3) skor += 30; else if (sel <= 8) skor += 18; else if (sel <= 18) skor += 5; else if (sel > 35) skor -= 25;
        }
        if (skor > skorMax) { skorMax = skor; terbaik = it; }
      }
      if (terbaik && skorMax >= 45) return simpan(terbaik);
    }
  } catch {}

  return simpan(null);
});

// ---- IPC setelan pill ----
ipcMain.handle("gcal:status", () => getGcal().statusRingkas());
ipcMain.handle("gcal:save", (_e, cfg) => getGcal().perbaruiSetelan(cfg || {}));
ipcMain.handle("gcal:login", () => getGcal().loginOAuth(require("electron").shell));
ipcMain.handle("gcal:logout", () => getGcal().putuskanOAuth());
ipcMain.handle("gcal:sync", (_e, ym) => getGcal().sinkronSekarang(ym));

ipcMain.handle("prefs:get", () => prefs);
ipcMain.handle("prefs:set", (_e, isi) => {
  const baru = { ...prefs, ...(isi || {}) };
  // batasi nilai supaya tak ada ukuran aneh
  baru.mode = ["kecil", "sedang", "besar"].includes(baru.mode) ? baru.mode : "sedang";
  baru.align = ["kiri", "tengah", "kanan"].includes(baru.align) ? baru.align : "tengah";
  baru.scale = Math.min(1.5, Math.max(0.75, Number(baru.scale) || 1));
  baru.lyricsOffset = Math.min(3, Math.max(-3, Number(baru.lyricsOffset) || 0));
  prefs = baru;
  simpanPrefs();
  if (isi && isi.hotkey && isi.hotkey !== hotkeyAktif) daftarkanHotkey(isi.hotkey);
  terapkanPrefs();
  return prefs;
});

// Sembunyi sementara (mis. 10 menit), lalu muncul sendiri.
let timerIstirahat = null;
ipcMain.on("pill:istirahat", (_e, menit) => {
  if (!pillWindow) return;
  const lama = Math.min(180, Math.max(1, Number(menit) || 10)) * 60000;
  pillWindow.hide();
  if (timerIstirahat) clearTimeout(timerIstirahat);
  timerIstirahat = setTimeout(() => {
    if (pillWindow) { pillWindow.show(); setExpanded(false); }
  }, lama);
  console.log("PILL istirahat " + lama / 60000 + " menit");
});

app.on("will-quit", () => {
  app.isQuitting = true;
  globalShortcut.unregisterAll();
  if (global.__lockinKursor) { clearInterval(global.__lockinKursor); global.__lockinKursor = null; }
  if (daemonProc) { try { daemonProc.kill(); } catch {} }
  if (serverProc) {
    try {
      serverProc.kill();
    } catch {}
  }
});
// Pill tetap hidup walau jendela app ditutup.
app.on("window-all-closed", () => {});
