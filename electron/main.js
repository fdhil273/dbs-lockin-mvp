const { app, BrowserWindow, globalShortcut, screen, ipcMain, session, desktopCapturer } = require("electron");
const path = require("path");
const fs = require("fs");
const { spawn } = require("child_process");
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

const PILL_W = 520;
const PILL_H = 660;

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

function createPill() {
  const { width } = screen.getPrimaryDisplay().workAreaSize;
  pillWindow = new BrowserWindow({
    width: PILL_W,
    height: PILL_H,
    x: Math.round((width - PILL_W) / 2),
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

  // Jendela selebar 520px, tapi hanya pulau kecil yang boleh menangkap klik.
  pillWindow.setIgnoreMouseEvents(true, { forward: true });

  // Jangan pernah hilang di belakang jendela lain.
  pillWindow.setAlwaysOnTop(true, "screen-saver");
  pillWindow.setVisibleOnAllWorkspaces(true, { visibleOnFullScreen: true });
  pillWindow.loadFile(path.join(__dirname, "pill.html"));

  pillWindow.on("closed", () => { pillWindow = null; });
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
  });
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

app.whenReady().then(async () => {
  await startServer();
  setTimeout(cekPillAktif, 4000);
  // Pill butuh mikrofon; izin lain tetap ditolak.
  session.defaultSession.setPermissionRequestHandler((_wc, permission, cb) => {
    cb(permission === "media" || permission === "audioCapture" || permission === "display-capture");
  });

  // Share screen / rekam layar: tanpa ini getDisplayMedia gagal di Electron.
  session.defaultSession.setDisplayMediaRequestHandler(
    async (_req, cb) => {
      const sources = await desktopCapturer.getSources({ types: ["screen", "window"] });
      const layar = sources.find((s) => s.name.toLowerCase().includes("entire screen")) || sources[0];
      cb({ video: layar, audio: "loopback" });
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

  const okToggle = globalShortcut.register("Control+Space", () => {
    if (!pillWindow) return createPill();
    const now = Date.now();
    if (now - lastToggle < 700) { console.log("TOGGLE diabaikan, jarak " + (now-lastToggle) + "ms"); return; }
    lastToggle = now;
    pillWindow.show();
    console.log("TOGGLE hotkey -> " + (!expanded) + " @ " + now);
    setExpanded(!expanded);
  });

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

ipcMain.on("pill:open", (_e, route) => showMain(route || "/dashboard"));
// Tutup pill = sembunyikan saja. App tetap hidup (musik/rapat/notif lanjut).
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
    return await r.json();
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
    return r.ok ? r.data : { error: r.data?.error || "gagal (" + r.status + ")" };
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

ipcMain.handle("media:now", async () => {
  try {
    return await bacaMediaSekarang();
  } catch {
    return { ada: false };
  }
});

// Lirik sinkron dari lrclib.net (gratis, tanpa kunci). Hasil disimpan sebentar.
const cacheLirik = new Map();
function uraiLrc(lrc) {
  return String(lrc || "")
    .split(/\r?\n/)
    .map((baris) => {
      const m = /^\[(\d{2}):(\d{2})\.(\d{2,3})\](.*)$/.exec(baris.trim());
      if (!m) return null;
      const detik = Number(m[1]) * 60 + Number(m[2]) + Number(m[3].padEnd(3, "0")) / 1000;
      const teks = m[4].trim();
      return teks ? { t: detik, teks } : null;
    })
    .filter(Boolean);
}

ipcMain.handle("media:lirik", async (_e, isi) => {
  const artis = String(isi?.artis || "").trim();
  const judul = String(isi?.judul || "").trim();
  if (!judul) return { baris: [] };
  const kunci = artis + "|" + judul;
  if (cacheLirik.has(kunci)) return cacheLirik.get(kunci);

  try {
    const url =
      "https://lrclib.net/api/get?artist_name=" + encodeURIComponent(artis) +
      "&track_name=" + encodeURIComponent(judul);
    const r = await fetch(url, { signal: AbortSignal.timeout(9000) });
    if (!r.ok) {
      const kosong = { baris: [] };
      cacheLirik.set(kunci, kosong);
      return kosong;
    }
    const j = await r.json();
    const hasil = { baris: uraiLrc(j.syncedLyrics), polos: j.plainLyrics || "" };
    cacheLirik.set(kunci, hasil);
    return hasil;
  } catch {
    return { baris: [] };
  }
});

app.on("will-quit", () => {
  globalShortcut.unregisterAll();
  if (serverProc) {
    try {
      serverProc.kill();
    } catch {}
  }
});
// Pill tetap hidup walau jendela app ditutup.
app.on("window-all-closed", () => {});
