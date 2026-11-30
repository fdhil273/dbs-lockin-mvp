const {
  app,
  BrowserWindow,
  globalShortcut,
  screen,
  ipcMain,
  session,
  desktopCapturer,
  Tray,
  Menu,
  nativeImage,
  powerMonitor,
  shell,
  safeStorage,
} = require("electron");
const path = require("path");
const fs = require("fs");
const os = require("os");
const crypto = require("crypto");
const { pathToFileURL } = require("url");
const { spawn, execFile } = require("child_process");
const { buatGcalManager } = require("./gcal");
const { createLocalStore, transcribeDetailed } = require("./local-store");
const { createRuntimeSecrets } = require("./runtime-secrets");

// PENTING: baca SHARED_DIR sebelum mengubah userData ke folder profil terpisah untuk Island.
const SHARED_DIR = process.env.LOCKIN_SHARED_DIR || global.__LOCKIN_SHARED_DIR || app.getPath("userData");
app.setPath("userData", path.join(SHARED_DIR, "island-profile"));
app.isQuitting = false;
if (process.platform === "win32") {
  try { app.setAppUserModelId("id.lockin.waicy"); } catch {}
}

const LOG = path.join(os.tmpdir(), "lockin-island.log");
const log = (m) => {
  try {
    fs.appendFileSync(LOG, new Date().toISOString() + " " + m + "\n");
  } catch {}
};

process.on("uncaughtException", (err) => {
  log("uncaughtException: " + (err && err.stack ? err.stack : String(err)));
});
process.on("unhandledRejection", (reason) => {
  log("unhandledRejection: " + (reason && reason.stack ? reason.stack : String(reason)));
});

log("=== island mulai (packaged=" + app.isPackaged + ", pid=" + process.pid + ") ===");

const gotIslandLock = app.requestSingleInstanceLock();
if (!gotIslandLock) {
  log("ISLAND sudah jalan — instance kedua ditutup");
  app.quit();
} else {
  runIslandMain();
}

function runIslandMain() {
  const IS_PROD = app.isPackaged;
  const HOSTED_URL = "https://lockin.web.id";
  const PAKAI_SERVER_LOKAL =
    !IS_PROD || process.env.LOCKIN_LOCAL_SERVER === "1" || !!process.env.LOCKIN_LOCAL_SERVER;
  const APP_URL =
    process.env.LOCKIN_URL ||
    (PAKAI_SERVER_LOKAL ? (IS_PROD ? "http://127.0.0.1:3001" : "http://localhost:3001") : HOSTED_URL);

  const PREFS_PATH = path.join(SHARED_DIR, "pill-prefs.json");
  const SHARED_PREFS_PATH = path.join(SHARED_DIR, "shared-prefs.json");
  const ISLAND_AUTH_PATH = path.join(SHARED_DIR, "island-auth.json");
  const ISLAND_PID_PATH = path.join(SHARED_DIR, "island-pid.json");
  const MAIN_PID_PATH = path.join(SHARED_DIR, "main-pid.json");
  const PILL_FILE_URL = pathToFileURL(path.join(__dirname, "pill.html")).href;

  function isExactPillUrl(url) {
    return (
      typeof url === "string" &&
      (url === PILL_FILE_URL || url.startsWith(PILL_FILE_URL + "#") || url.startsWith(PILL_FILE_URL + "?"))
    );
  }

  function isTrustedPillSender(e) {
    const frameUrl = e && e.senderFrame && typeof e.senderFrame.url === "string" ? e.senderFrame.url : "";
    return isExactPillUrl(frameUrl);
  }

  const VALID_MOM_STYLES = new Set(["formal", "executive", "standup", "lecture", "brief"]);
  function normalizeMomStyle(raw) {
    const clean = typeof raw === "string" ? raw.trim().toLowerCase() : "";
    return VALID_MOM_STYLES.has(clean) ? clean : "formal";
  }

  function getSttOptions() {
    const provider = String((prefs && prefs.sttProvider) || env("STT_PROVIDER") || "").trim();
    const baseUrl = String((prefs && prefs.sttBaseUrl) || env("STT_BASE_URL") || "").trim();
    const model = String((prefs && prefs.sttModel) || env("STT_MODEL") || "whisper-1").trim();
    return {
      sttProvider: provider || undefined,
      sttBaseUrl: baseUrl || undefined,
      sttModel: model || "whisper-1",
    };
  }

  function protectSecret(plainText) {
    try {
      if (safeStorage && typeof safeStorage.isEncryptionAvailable === "function" && safeStorage.isEncryptionAvailable()) {
        return safeStorage.encryptString(String(plainText)).toString("base64");
      }
    } catch {}
    return null;
  }

  function unprotectSecret(b64) {
    try {
      if (safeStorage && typeof safeStorage.decryptString === "function") {
        return safeStorage.decryptString(Buffer.from(String(b64), "base64"));
      }
    } catch {}
    return null;
  }

  const runtimeSecrets = createRuntimeSecrets({
    sharedDir: SHARED_DIR,
    isPackaged: IS_PROD,
    safeStorage,
  });

  let userAktif = "";
  const localStore = createLocalStore({
    sharedDir: SHARED_DIR,
    protect: protectSecret,
    unprotect: unprotectSecret,
  });
  let syncingLocal = false;

  let pillWindow = null;
  let islandTray = null;
  let expanded = false;
  let lastToggle = 0;
  let viewAktif = "agent";
  let capsuleMode = "normal"; // normal | idle | musik | rekam | osd | toast
  let hovering = false;
  let pillBusy = false;
  let ignoreNow = true;
  let hoverOpenTimer = null;
  let sysNotifSeeded = false;
  const seenSysNotifIds = new Set();
  let recentSysNotifs = [];
  let hiddenByUser = false;
  let hiddenBySetting = false;
  let pillAktifCache = true;
  let disembunyikanFullscreen = false;
  let timerIstirahat = null;
  let pickedMeetingSourceId = null;
  let pickedMeetingSourceAt = 0;
  let activeMeetingSourceId = null;
  let lastSharedPrefsStr = "";
  let lastLocalPillToggleAt = 0;

  const UKURAN = {
    kecil: [424, 248],
    sedang: [475, 275],
    besar: [562, 326],
  };
  const JENDELA_MARGIN = 40;
  const TINGGI = { kalender: 275, agent: 252, meeting: 238, kontrol: 217, musik: 295 };
  const KAPSUL_W = { idle: 78, normal: 207, musik: 356, rekam: 326, osd: 326, toast: 295 };
  const SHELL_CLASSES = new Set([
    "Progman",
    "WorkerW",
    "Shell_TrayWnd",
    "NotifyIconOverflowWindow",
    "Windows.UI.Core.CoreWindow",
    "MultitaskingViewFrame",
    "TaskListThumbnailWnd",
    "XamlExplorerHostIslandWindow",
    "ForegroundStaging",
  ]);

  const PREFS_AWAL = {
    mode: "sedang",
    scale: 1,
    align: "tengah",
    tabOrder: ["hari", "kalender", "buat"],
    hiddenTabs: [],
    hotkey: "Control+Space",
    yieldFullscreen: false,
    hideInCaptures: false,
    lyricsOffset: 0,
    miniClock: "waktu",
    lang: "en",
  };

  let prefs = { ...PREFS_AWAL };
  try {
    if (fs.existsSync(PREFS_PATH)) {
      const parsedPrefs = JSON.parse(fs.readFileSync(PREFS_PATH, "utf8"));
      prefs = { ...PREFS_AWAL, ...parsedPrefs };
      if (prefs.lang !== "id") prefs.lang = "en";
    }
  } catch {}

  function formatLocalDate(d = new Date()) {
    const dt = d instanceof Date ? d : new Date(d);
    const y = dt.getFullYear();
    const m = String(dt.getMonth() + 1).padStart(2, "0");
    const day = String(dt.getDate()).padStart(2, "0");
    return `${y}-${m}-${day}`;
  }

  function writeJsonAtomic(filePath, data) {
    try {
      fs.mkdirSync(path.dirname(filePath), { recursive: true });
      const tmp = filePath + ".tmp." + process.pid;
      fs.writeFileSync(tmp, JSON.stringify(data, null, 2));
      try {
        fs.renameSync(tmp, filePath);
      } catch {
        fs.writeFileSync(filePath, JSON.stringify(data, null, 2));
        try { fs.unlinkSync(tmp); } catch {}
      }
    } catch {}
  }

  function writeIslandPid() {
    writeJsonAtomic(ISLAND_PID_PATH, { pid: process.pid, startedAt: Date.now() });
  }

  function removeIslandPid() {
    try {
      if (!fs.existsSync(ISLAND_PID_PATH)) return;
      const j = JSON.parse(fs.readFileSync(ISLAND_PID_PATH, "utf8"));
      if (j && j.pid === process.pid) fs.unlinkSync(ISLAND_PID_PATH);
    } catch {}
  }

  function readMainPid() {
    try {
      if (!fs.existsSync(MAIN_PID_PATH)) return 0;
      const j = JSON.parse(fs.readFileSync(MAIN_PID_PATH, "utf8"));
      return Number(j && j.pid) || 0;
    } catch {
      return 0;
    }
  }

  function normalizeSharedPrefs(raw) {
    return {
      lang: raw && raw.lang === "id" ? "id" : "en",
      theme: raw && ["system", "light", "dark"].includes(raw.theme) ? raw.theme : "system",
      pillAktif: raw && typeof raw.pillAktif === "boolean" ? raw.pillAktif : true,
    };
  }

  function readSharedPrefs() {
    try {
      if (fs.existsSync(SHARED_PREFS_PATH)) {
        return normalizeSharedPrefs(JSON.parse(fs.readFileSync(SHARED_PREFS_PATH, "utf8")));
      }
    } catch {}
    return { lang: prefs.lang === "id" ? "id" : "en", theme: "system", pillAktif: true };
  }

  function updateSharedPrefs(patch) {
    const next = normalizeSharedPrefs({ ...readSharedPrefs(), ...(patch || {}) });
    lastSharedPrefsStr = JSON.stringify(next);
    writeJsonAtomic(SHARED_PREFS_PATH, next);
    return next;
  }

  function simpanPrefs() {
    writeJsonAtomic(PREFS_PATH, prefs);
  }

  // Sinkronkan bahasa & status aktif awal dari shared-prefs.json / pill-prefs.json
  const initialShared = readSharedPrefs();
  if (fs.existsSync(SHARED_PREFS_PATH)) {
    prefs.lang = initialShared.lang;
    hiddenBySetting = !initialShared.pillAktif;
  } else if (prefs && prefs.pillAktif === false) {
    hiddenBySetting = true;
  }
  pillAktifCache = !hiddenBySetting;
  lastSharedPrefsStr = JSON.stringify(initialShared);

  function shouldStayVisible() {
    return !hiddenByUser && !hiddenBySetting && !disembunyikanFullscreen;
  }

  function sendPill(channel, ...args) {
    if (!pillWindow || pillWindow.isDestroyed()) return;
    if (!pillWindow.webContents || pillWindow.webContents.isDestroyed()) return;
    try {
      pillWindow.webContents.send(channel, ...args);
    } catch {}
  }

  function currentMergedPrefs() {
    const shared = readSharedPrefs();
    return { ...prefs, lang: shared.lang, theme: shared.theme, pillAktif: shared.pillAktif };
  }

  function ukuranJendela(nama) {
    const view = nama || viewAktif;
    const [wBase] = UKURAN[prefs.mode] || UKURAN.sedang;
    const rasio = { kecil: 0.892, sedang: 1, besar: 1.184 }[prefs.mode] || 1;
    const s = Math.min(1.5, Math.max(0.75, Number(prefs.scale) || 1));
    const hBase = Math.round(((TINGGI && TINGGI[view]) || 275) * rasio);
    return { w: Math.round(wBase * s) + JENDELA_MARGIN, h: Math.round(hBase * s) + JENDELA_MARGIN };
  }

  function kotakKapsul() {
    if (expanded) {
      const [wBase] = UKURAN[prefs.mode] || UKURAN.sedang;
      const rasio = { kecil: 0.892, sedang: 1, besar: 1.184 }[prefs.mode] || 1;
      const s = Math.min(1.5, Math.max(0.75, Number(prefs.scale) || 1));
      return [Math.round(wBase * s), Math.round((TINGGI[viewAktif] || 275) * rasio * s)];
    }
    if (capsuleMode === "musik") return [356, 44];
    if (capsuleMode === "osd" || capsuleMode === "rekam") return [326, 42];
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

  function clampBounds(w, h) {
    const wa = screen.getPrimaryDisplay().workArea;
    let x = posisiX(w);
    const minX = wa.x;
    const maxX = wa.x + Math.max(0, wa.width - w);
    if (x < minX) x = minX;
    if (x > maxX) x = maxX;
    return { x, y: Math.max(0, wa.y), width: w, height: h };
  }

  function terapkanPrefs() {
    if (!pillWindow || pillWindow.isDestroyed()) return;
    const { w, h } = ukuranJendela();
    try { pillWindow.setBounds(clampBounds(w, h)); } catch {}
    try { pillWindow.setContentProtection(!!prefs.hideInCaptures); } catch {}
    sendPill("pill:prefs", currentMergedPrefs());
  }

  function applyPillAktif(mau) {
    const target = !!mau;
    if (target === pillAktifCache && hiddenBySetting === !target) return;
    pillAktifCache = target;
    log("SETELAN pillAktif -> " + target);
    if (!target) {
      hiddenBySetting = true;
      if (pillWindow && !pillWindow.isDestroyed()) pillWindow.hide();
    } else {
      hiddenBySetting = false;
      if (pillWindow && !pillWindow.isDestroyed()) {
        if (shouldStayVisible()) {
          pillWindow.showInactive();
          pillWindow.setAlwaysOnTop(true, "screen-saver");
        }
      } else {
        createPill();
      }
    }
  }

  let sharedWatchDebounce = null;
  function checkSharedPrefsWatcher() {
    try {
      const next = readSharedPrefs();
      const serialized = JSON.stringify(next);
      if (serialized === lastSharedPrefsStr) return;
      lastSharedPrefsStr = serialized;
      const langChanged = prefs.lang !== next.lang;
      if (langChanged) {
        prefs.lang = next.lang;
        simpanPrefs();
      }
      if (typeof next.pillAktif === "boolean" && next.pillAktif !== pillAktifCache) {
        lastLocalPillToggleAt = Date.now();
        applyPillAktif(next.pillAktif);
      }
      sendPill("pill:prefs", { ...prefs, lang: next.lang, theme: next.theme, pillAktif: next.pillAktif });
      if (langChanged) refreshIslandTrayMenu();
    } catch {}
  }

  function startWatchingSharedPrefs() {
    try {
      fs.mkdirSync(SHARED_DIR, { recursive: true });
      fs.watch(SHARED_DIR, (_eventType, filename) => {
        if (filename && filename !== "shared-prefs.json") return;
        clearTimeout(sharedWatchDebounce);
        sharedWatchDebounce = setTimeout(checkSharedPrefsWatcher, 30);
      });
    } catch {}
    setInterval(checkSharedPrefsWatcher, 2000);
  }

  function env(key) {
    return runtimeSecrets.getSecret(key);
  }

  const userIdDariCookie = (header) => {
    const m = /(?:^|;\s*)lockin_session=([^.;\s]+)/.exec(String(header || ""));
    return m ? m[1] : "";
  };

  const setAktifUser = (uid) => {
    const next = String(uid || "");
    if (next === userAktif) return;
    userAktif = next;
    try { localStore.setUser(next); } catch (e) { log("setUser local gagal: " + e.message); }
    try { if (gcal) gcal.setUser(next); } catch (e) { log("setUser gcal gagal: " + e.message); }
    log("[auth] akun aktif -> " + (next || "anon"));
  };

  async function cookieHeader() {
    let header = "";
    try {
      if (!fs.existsSync(ISLAND_AUTH_PATH)) {
        header = "";
      } else {
        const raw = JSON.parse(fs.readFileSync(ISLAND_AUTH_PATH, "utf8"));
        let data = raw;
        if (raw && raw.v === 2 && typeof raw.enc === "string") {
          const dec = unprotectSecret(raw.enc);
          if (dec) {
            data = JSON.parse(dec);
          } else {
            log("[auth] dekripsi island-auth gagal (kunci DPAPI beda proses)");
            data = null;
          }
        }
        if (data && typeof data.header === "string" && data.header) {
          header = data.header;
        } else if (data && Array.isArray(data.cookies) && data.cookies.length) {
          header = data.cookies.map((c) => `${c.name}=${c.value}`).join("; ");
        }
      }
    } catch (e) {
      log("[auth] baca island-auth gagal: " + (e && e.message));
      header = "";
    }
    // Selalu sinkronkan akun aktif, termasuk saat kosong (logout) supaya cache
    // dan antrean akun sebelumnya tidak terbawa.
    setAktifUser(userIdDariCookie(header));
    return header;
  }

  function pasangPenjaga(win) {
    try {
      win.webContents.setWindowOpenHandler(() => ({ action: "deny" }));
      win.webContents.on("will-navigate", (e, url) => {
        if (!isExactPillUrl(url)) e.preventDefault();
      });
    } catch {}
  }

  function sanitizeRoute(route) {
    if (typeof route !== "string") return "/dashboard";
    const trimmed = route.trim();
    if (!trimmed.startsWith("/") || trimmed.startsWith("//") || trimmed.includes("..")) return "/dashboard";
    return /^\/[a-z0-9\/_-]*(?:\?[a-z0-9_=&%.-]*)?$/i.test(trimmed) ? trimmed : "/dashboard";
  }

  function launchMainDashboard(route = "/dashboard") {
    const aman = sanitizeRoute(route);
    const baseArgs = app.isPackaged ? [] : [path.join(__dirname, "..")];
    try {
      const child = spawn(
        process.execPath,
        [...baseArgs, "--no-island", "--open-route=" + aman],
        {
          detached: true,
          stdio: "ignore",
          env: { ...process.env, LOCKIN_SHARED_DIR: SHARED_DIR },
        }
      );
      child.unref();
    } catch (e) {
      log("launchMainDashboard gagal: " + e.message);
    }
  }

  // ==================== GOOGLE CALENDAR ====================
  let gcal = null;
  function getGcal() {
    if (!gcal) {
      gcal = buatGcalManager({
        userDataDir: SHARED_DIR,
        envGetter: (k) => env(k) || "",
        protect: protectSecret,
        unprotect: unprotectSecret,
        userId: userAktif,
      });
    }
    return gcal;
  }

  // ==================== DAEMON POWERSHELL MENETAP ====================
  let daemonProc = null;
  let daemonSeq = 1;
  let daemonBuf = "";
  const daemonPending = new Map();

  function startDaemon() {
    if (daemonProc) return;
    const skrip = path.join(__dirname, "daemon.ps1");
    if (!fs.existsSync(skrip)) {
      log("DAEMON tidak ada: " + skrip);
      return;
    }
    daemonProc = spawn(
      "powershell.exe",
      ["-NoProfile", "-ExecutionPolicy", "Bypass", "-File", skrip],
      { windowsHide: true, stdio: ["pipe", "pipe", "ignore"] }
    );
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
          if (msg.event === "osd") {
            sendPill("pill:osd", {
              kind: msg.kind,
              value: Number(msg.value) || 0,
              muted: !!msg.muted,
            });
            continue;
          }
          if (msg.event === "pointerdown") {
            if (expanded && !pillBusy && pillWindow && !pillWindow.isDestroyed() && pillWindow.isVisible()) {
              const pt = screen.getCursorScreenPoint();
              const b = pillWindow.getBounds();
              const [iw, ih] = kotakKapsul();
              const left = b.x + Math.round((b.width - iw) / 2);
              const top = b.y + 4;
              const clickedInside =
                pt.x >= left - 8 &&
                pt.x <= left + iw + 8 &&
                pt.y >= top - 6 &&
                pt.y <= top + ih + 8;
              if (!clickedInside) {
                setExpanded(false);
              }
            }
            continue;
          }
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
      for (const [, v] of daemonPending) {
        clearTimeout(v.timer);
        v.resolve(null);
      }
      daemonPending.clear();
      if (!app.isQuitting) setTimeout(startDaemon, 1200);
    });
    log("DAEMON mulai");
  }

  function callDaemon(payload, timeoutMs = 4500) {
    startDaemon();
    return new Promise((resolve) => {
      if (!daemonProc || !daemonProc.stdin.writable) return resolve(null);
      const id = daemonSeq++;
      const timer = setTimeout(() => {
        daemonPending.delete(id);
        resolve(null);
      }, timeoutMs);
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

  // ==================== PILL WINDOW ====================
  function setIgnoreSafe(ignore) {
    if (!pillWindow || pillWindow.isDestroyed() || ignore === ignoreNow) return;
    ignoreNow = ignore;
    try {
      pillWindow.setIgnoreMouseEvents(ignore);
    } catch {}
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
      if (capsuleMode === "idle") sendPill("pill:wake");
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

  function createPill() {
    if (pillWindow && !pillWindow.isDestroyed()) return;
    const { w, h } = ukuranJendela();
    const bounds = clampBounds(w, h);
    const iconPath = path.join(__dirname, "assets", "icon.png");
    const icoPath = path.join(__dirname, "assets", "icon.ico");
    const winIcon = process.platform === "win32" && fs.existsSync(icoPath) ? icoPath : iconPath;
    pillWindow = new BrowserWindow({
      width: bounds.width,
      height: bounds.height,
      x: bounds.x,
      y: bounds.y,
      frame: false,
      transparent: true,
      resizable: false,
      movable: false,
      skipTaskbar: true,
      alwaysOnTop: true,
      hasShadow: false,
      focusable: true,
      show: shouldStayVisible(),
      ...(fs.existsSync(winIcon) ? { icon: winIcon } : {}),
      webPreferences: {
        preload: path.join(__dirname, "preload.js"),
        contextIsolation: true,
        nodeIntegration: false,
        sandbox: true,
      },
    });

    pasangPenjaga(pillWindow);
    ignoreNow = true;
    pillWindow.setIgnoreMouseEvents(true);
    pillWindow.setAlwaysOnTop(true, "screen-saver");
    pillWindow.setVisibleOnAllWorkspaces(true, { visibleOnFullScreen: true });

    pillWindow.loadFile(path.join(__dirname, "pill.html"));

    pillWindow.on("closed", () => {
      pillWindow = null;
    });

    pillWindow.on("blur", () => {
      setTimeout(() => {
        if (!pillWindow || pillWindow.isDestroyed()) return;
        if (expanded && !pillBusy && !pillWindow.isFocused()) {
          setExpanded(false);
        }
      }, 80);
    });

    if (!global.__lockinKursor) {
      global.__lockinKursor = setInterval(cekKursorRingan, 75);
    }

    pillWindow.webContents.on("render-process-gone", (_e, d) => {
      log("PILL renderer gone: " + JSON.stringify(d));
      try {
        if (pillWindow && !pillWindow.isDestroyed()) pillWindow.destroy();
      } catch {}
      pillWindow = null;
      if (!app.isQuitting) {
        setTimeout(() => {
          if (!pillWindow && !app.isQuitting) createPill();
        }, 800);
      }
    });

    pillWindow.webContents.on("did-finish-load", () => {
      sendPill("pill:state", expanded);
      sendPill("pill:prefs", currentMergedPrefs());
    });

    try {
      pillWindow.setContentProtection(!!prefs.hideInCaptures);
    } catch {}
  }

  function setExpanded(next) {
    expanded = !!next;
    sendPill("pill:state", expanded);
  }

  function togglePillPanel() {
    if (!pillWindow || pillWindow.isDestroyed()) {
      hiddenByUser = false;
      createPill();
      return;
    }
    const now = Date.now();
    if (now - lastToggle < 700) return;
    lastToggle = now;
    hiddenByUser = false;
    try {
      pillWindow.show();
      pillWindow.setAlwaysOnTop(true, "screen-saver");
    } catch {}
    setExpanded(!expanded);
  }

  let hotkeyAktif = null;
  function daftarkanHotkey(combo) {
    if (hotkeyAktif) {
      try { globalShortcut.unregister(hotkeyAktif); } catch {}
      hotkeyAktif = null;
    }
    const dipakai = combo || "Control+Space";
    let ok = false;
    try {
      ok = globalShortcut.register(dipakai, togglePillPanel);
    } catch {}
    if (ok) {
      hotkeyAktif = dipakai;
    } else if (dipakai !== "Control+Space") {
      log("HOTKEY " + dipakai + " gagal, kembali ke Control+Space");
      let balik = false;
      try {
        balik = globalShortcut.register("Control+Space", togglePillPanel);
      } catch {}
      if (balik) {
        hotkeyAktif = "Control+Space";
        prefs.hotkey = "Control+Space";
        simpanPrefs();
        sendPill("pill:prefs", currentMergedPrefs());
      }
    }
    log("HOTKEY " + dipakai + " = " + ok + " (aktif: " + hotkeyAktif + ")");
    return ok;
  }

  // ---- Deteksi fullscreen ringan via daemon.ps1 (tanpa spawn powershell tiap 5s) ----
  let fullscreenChecking = false;
  async function cekFullscreen() {
    if (!prefs.yieldFullscreen) {
      if (disembunyikanFullscreen) {
        disembunyikanFullscreen = false;
        if (pillWindow && !pillWindow.isDestroyed() && shouldStayVisible()) {
          try {
            pillWindow.showInactive();
            pillWindow.setAlwaysOnTop(true, "screen-saver");
          } catch {}
        }
      }
      return;
    }
    if (!pillWindow || pillWindow.isDestroyed() || fullscreenChecking) return;
    if ((expanded || hovering) && !disembunyikanFullscreen) return;
    fullscreenChecking = true;
    try {
      const info = await callDaemon({ op: "foreground" }, 1500);
      if (!info || !info.w || !info.h) return;
      if (SHELL_CLASSES.has(info.cls)) {
        if (disembunyikanFullscreen) {
          disembunyikanFullscreen = false;
          if (pillWindow && !pillWindow.isDestroyed() && shouldStayVisible()) {
            pillWindow.showInactive();
            pillWindow.setAlwaysOnTop(true, "screen-saver");
          }
        }
        return;
      }
      const mainPid = readMainPid();
      const milikKita = info.pid === process.pid || (mainPid > 0 && info.pid === mainPid);
      const layar = screen.getPrimaryDisplay().bounds;
      const styleNum = Number(info.style) || 0;
      const isMaximizedDesktopWin = (styleNum & 0x01000000) !== 0 || (styleNum & 0x00C00000) !== 0;
      const penuh = info.w >= layar.width - 4 && info.h >= layar.height - 4 && !isMaximizedDesktopWin;

      if (penuh && !milikKita && !disembunyikanFullscreen) {
        disembunyikanFullscreen = true;
        if (pillWindow && !pillWindow.isDestroyed()) pillWindow.hide();
        log("PILL disembunyikan (fullscreen cls=" + info.cls + ")");
      } else if ((!penuh || milikKita) && disembunyikanFullscreen) {
        disembunyikanFullscreen = false;
        if (pillWindow && !pillWindow.isDestroyed() && shouldStayVisible()) {
          pillWindow.showInactive();
          pillWindow.setAlwaysOnTop(true, "screen-saver");
        }
        log("PILL muncul lagi");
      }
    } catch {} finally {
      fullscreenChecking = false;
    }
  }

  // ---- Island System Tray ----
  function refreshIslandTrayMenu() {
    if (!islandTray) return;
    try {
      const { lang } = readSharedPrefs();
      const isEn = lang === "en";
      const menu = Menu.buildFromTemplate([
        {
          label: isEn ? "Show / Toggle Island" : "Tampilkan / Toggle Island",
          click: () => {
            if (!pillWindow || pillWindow.isDestroyed()) {
              hiddenByUser = false;
              hiddenBySetting = false;
              createPill();
              return;
            }
            if (!pillWindow.isVisible() || hiddenByUser) {
              hiddenByUser = false;
              hiddenBySetting = false;
              pillWindow.show();
              pillWindow.setAlwaysOnTop(true, "screen-saver");
              setExpanded(true);
            } else {
              setExpanded(!expanded);
            }
          },
        },
        {
          label: isEn ? "Open Dashboard" : "Buka Dashboard",
          click: () => launchMainDashboard("/dashboard"),
        },
        {
          label: isEn ? "Reload Island" : "Muat Ulang Island",
          click: () => {
            hiddenByUser = false;
            if (pillWindow && !pillWindow.isDestroyed()) {
              try { pillWindow.reload(); } catch { createPill(); }
            } else {
              createPill();
            }
          },
        },
        { type: "separator" },
        {
          label: isEn ? "Quit Island" : "Keluar Island",
          click: () => {
            app.isQuitting = true;
            app.quit();
          },
        },
      ]);
      islandTray.setContextMenu(menu);
      islandTray.setToolTip("LockIn Dynamic Island");
    } catch (e) {
      log("refreshIslandTrayMenu gagal: " + e.message);
    }
  }

  function createIslandTray() {
    try {
      const iconPath = path.join(__dirname, "assets", "icon.png");
      if (!fs.existsSync(iconPath)) return;
      const img = nativeImage.createFromPath(iconPath);
      if (img.isEmpty()) return;
      islandTray = new Tray(img.resize({ width: 16, height: 16 }));
      islandTray.on("click", () => {
        if (!pillWindow || pillWindow.isDestroyed()) {
          hiddenByUser = false;
          createPill();
          return;
        }
        if (!pillWindow.isVisible() || hiddenByUser) {
          hiddenByUser = false;
          pillWindow.show();
          pillWindow.setAlwaysOnTop(true, "screen-saver");
        } else {
          setExpanded(!expanded);
        }
      });
      refreshIslandTrayMenu();
    } catch (e) {
      log("createIslandTray gagal: " + e.message);
    }
  }

  // ---- API & Offline Resilience ----
  async function apiJalan(pathUrl, opts = {}, timeoutMs = 15000) {
    const ck = await cookieHeader();
    const r = await fetch(APP_URL + pathUrl, {
      ...opts,
      headers: {
        "Content-Type": "application/json",
        Cookie: ck,
        ...(opts.headers || {}),
      },
      cache: "no-store",
      signal: opts.signal || AbortSignal.timeout(timeoutMs),
    });
    const data = await r.json().catch(() => ({}));
    return { ok: r.ok, status: r.status, data };
  }

  async function cekPillAktif() {
    try {
      if (Date.now() - lastLocalPillToggleAt < 6000) return;
      const r = await apiJalan("/api/prefs", {}, 4000);
      if (!r.ok || typeof r.data?.pillAktif !== "boolean") return;
      const mau = r.data.pillAktif;
      if (mau === pillAktifCache) return;
      applyPillAktif(mau);
      updateSharedPrefs({ pillAktif: mau });
      try {
        prefs.pillAktif = mau;
        simpanPrefs();
      } catch {}
    } catch {}
  }

  // ---- IPC handlers ----
  ipcMain.handle("pill:toggle", (_e, next) => {
    setExpanded(typeof next === "boolean" ? next : !expanded);
    return expanded;
  });

  // PENTING: tanpa opsi forward mouse hook global — cekKursorRingan() menangani click-through
  ipcMain.on("pill:hover", (_e, over) => {
    hovering = !!over;
  });

  ipcMain.on("pill:busy", (_e, busy) => {
    pillBusy = !!busy;
  });

  ipcMain.on("pill:remind", () => {
    if (!pillWindow || pillWindow.isDestroyed() || expanded) return;
    setExpanded(true);
    setTimeout(() => {
      if (!hovering) setExpanded(false);
    }, 8000);
  });

  ipcMain.on("pill:open", (_e, route) => {
    launchMainDashboard(route);
  });

  ipcMain.on("pill:sembunyi", () => {
    hiddenByUser = true;
    if (pillWindow && !pillWindow.isDestroyed()) pillWindow.hide();
  });

  ipcMain.on("pill:istirahat", (_e, menit) => {
    if (!pillWindow || pillWindow.isDestroyed()) return;
    const lama = Math.min(180, Math.max(1, Number(menit) || 10)) * 60000;
    hiddenByUser = true;
    pillWindow.hide();
    if (timerIstirahat) clearTimeout(timerIstirahat);
    timerIstirahat = setTimeout(() => {
      hiddenByUser = false;
      if (pillWindow && !pillWindow.isDestroyed() && shouldStayVisible()) {
        pillWindow.showInactive();
        pillWindow.setAlwaysOnTop(true, "screen-saver");
        setExpanded(false);
      }
    }, lama);
    log("PILL istirahat " + lama / 60000 + " menit");
  });

  ipcMain.on("pill:quit", () => {
    app.isQuitting = true;
    app.quit();
  });

  ipcMain.on("pill:capsule", (_e, mode) => {
    capsuleMode = String(mode || "normal");
  });

  ipcMain.handle("pill:capsulebobot", (_e, mode) => ({ ok: true, w: KAPSUL_W[mode] || 207 }));

  ipcMain.handle("pill:view", (_e, nama) => {
    viewAktif = TINGGI[nama] ? nama : "agent";
    const { w, h } = ukuranJendela(viewAktif);
    if (pillWindow && !pillWindow.isDestroyed()) {
      try { pillWindow.setBounds(clampBounds(w, h)); } catch {}
    }
    return { ok: true, h };
  });

  ipcMain.handle("pill:sysinfo", async () => {
    const d = await callDaemon({ op: "sysinfo" }, 3000);
    return d || {};
  });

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

  ipcMain.handle("pill:aksi", async (e, aksi, nilai, opts) => {
    if (!isTrustedPillSender(e)) {
      return { ok: false, alasan: "unauthorized" };
    }
    if ((aksi === "kunci" || aksi === "wifi" || aksi === "bt") && !(opts && opts.confirm === true)) {
      return { ok: false, reason: "confirm_required", alasan: "confirm_required" };
    }
    if (aksi !== "settings") {
      const d = await callDaemon({ op: aksi, nilai }, 4500);
      if (d && typeof d === "object" && d.ok) return d;
    }
    const pw = (skrip) =>
      new Promise((res, rej) =>
        execFile(
          "powershell.exe",
          ["-NoProfile", "-Command", skrip],
          { windowsHide: true, timeout: 8000 },
          (err, stdout) => (err ? rej(err) : res(String(stdout || "").trim()))
        )
      );

    try {
      if (aksi === "kunci") {
        await pw("rundll32.exe user32.dll,LockWorkStation");
        return { ok: true };
      }

      if (aksi === "wifi" || aksi === "bt") {
        const jenis = aksi === "wifi" ? 1 : 2;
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
        await pw(
          `$inst = Get-CimInstance -Namespace root/WMI -ClassName WmiMonitorBrightnessMethods | Select-Object -First 1; if ($inst) { Invoke-CimMethod -InputObject $inst -MethodName WmiSetBrightness -Arguments @{ Timeout = [uint32]1; Brightness = [byte]${persen} } | Out-Null }`
        );
        return { ok: true };
      }

      if (aksi === "volume") {
        const tombol = Number(nilai) > 0 ? 175 : 174;
        await pw(`(New-Object -ComObject WScript.Shell).SendKeys([char]${tombol})`);
        return { ok: true };
      }

      if (aksi === "settings") {
        const izin = [
          "ms-settings:network-wifi",
          "ms-settings:bluetooth",
          "ms-settings:batterysaver",
          "ms-settings:nightlight",
          "ms-settings:display",
          "ms-settings:notifications",
          "ms-settings:colors",
        ];
        const url = izin.includes(String(nilai)) ? String(nilai) : "ms-settings:";
        await shell.openExternal(url);
        return { ok: true };
      }

      return { ok: false, alasan: "aksi tidak dikenal" };
    } catch (e) {
      return { ok: false, alasan: String(e && e.message ? e.message : e).slice(0, 120) };
    }
  });

  ipcMain.handle("meeting:sources", async () => {
    try {
      const sources = await desktopCapturer.getSources({
        types: ["window", "screen"],
        thumbnailSize: { width: 240, height: 135 },
        fetchWindowIcons: true,
      });
      return sources.map((s) => ({
        id: s.id,
        name: s.name,
        kind: s.id.startsWith("screen:") ? "screen" : "window",
        thumbnail: s.thumbnail && !s.thumbnail.isEmpty() ? s.thumbnail.toDataURL() : "",
        icon: s.appIcon && !s.appIcon.isEmpty() ? s.appIcon.toDataURL() : "",
      }));
    } catch (e) {
      log("meeting:sources gagal: " + e.message);
      return [];
    }
  });

  ipcMain.handle("meeting:pick", (e, sourceId) => {
    if (!isTrustedPillSender(e)) {
      return { ok: false, error: "unauthorized" };
    }
    const id = typeof sourceId === "string" && sourceId.trim() ? sourceId.trim() : null;
    pickedMeetingSourceId = id;
    pickedMeetingSourceAt = id ? Date.now() : 0;
    activeMeetingSourceId = id;
    return { ok: !!id };
  });

  // ---- M-06: In-Meeting Slide Capture (1280x720, <= 2 MB) ----
  const MAX_SLIDE_DATAURL_LEN = 2 * 1024 * 1024;
  ipcMain.handle("pill:capture-slide", async (e, sourceId) => {
    if (!isTrustedPillSender(e)) {
      return { ok: false, error: "unauthorized" };
    }
    try {
      const requestedId =
        typeof sourceId === "string" && sourceId.trim()
          ? sourceId.trim()
          : activeMeetingSourceId;
      const sources = await desktopCapturer.getSources({
        types: ["window", "screen"],
        thumbnailSize: { width: 1280, height: 720 },
      });
      if (!Array.isArray(sources) || sources.length === 0) {
        return { ok: false, error: "no_sources" };
      }
      const chosen =
        (requestedId && sources.find((s) => s.id === requestedId)) ||
        sources.find((s) => s.id.startsWith("screen:")) ||
        sources[0];

      if (!chosen || !chosen.thumbnail || chosen.thumbnail.isEmpty()) {
        return { ok: false, error: "empty_thumbnail" };
      }

      let img = chosen.thumbnail;
      let jpgBuf = img.toJPEG(82);
      let dataUrl = "data:image/jpeg;base64," + jpgBuf.toString("base64");
      if (dataUrl.length > MAX_SLIDE_DATAURL_LEN) {
        jpgBuf = img.toJPEG(62);
        dataUrl = "data:image/jpeg;base64," + jpgBuf.toString("base64");
      }
      if (dataUrl.length > MAX_SLIDE_DATAURL_LEN) {
        img = img.resize({ width: 960, height: 540 });
        jpgBuf = img.toJPEG(65);
        dataUrl = "data:image/jpeg;base64," + jpgBuf.toString("base64");
      }
      if (dataUrl.length > MAX_SLIDE_DATAURL_LEN) {
        return { ok: false, error: "image_too_large" };
      }

      return {
        ok: true,
        dataUrl,
        sourceName: chosen.name || "",
      };
    } catch (err) {
      log("pill:capture-slide gagal: " + (err && err.message ? err.message : err));
      return { ok: false, error: "capture_failed" };
    }
  });

  // ---- M-07: Live Meeting Q&A ("Tanya AI") ----
  ipcMain.handle("pill:live-qa", async (e, payload) => {
    if (!isTrustedPillSender(e)) {
      return { ok: false, error: "unauthorized", answer: "", sources: [] };
    }
    try {
      const question = typeof payload?.question === "string" ? payload.question.trim().slice(0, 1000) : "";
      if (question.length < 2) {
        return { ok: false, error: "pertanyaan terlalu pendek", answer: "", sources: [] };
      }
      const liveTranscript =
        typeof payload?.liveTranscript === "string" ? payload.liveTranscript.trim().slice(-16000) : "";
      const projectId =
        typeof payload?.projectId === "string" && payload.projectId.trim()
          ? payload.projectId.trim()
          : undefined;
      const lang = payload?.lang === "en" ? "en" : payload?.lang === "id" ? "id" : prefs.lang === "id" ? "id" : "en";

      const ck = await cookieHeader();
      if (!ck) {
        return {
          ok: false,
          error: lang === "en" ? "Sign in on Main App to use Live Q&A." : "Login di App utama untuk memakai Tanya AI.",
          answer: "",
          sources: [],
        };
      }

      const r = await apiJalan(
        "/api/meeting/live-qa",
        {
          method: "POST",
          body: JSON.stringify({ question, liveTranscript, projectId, lang }),
        },
        35000
      );
      if (!r.ok) {
        return {
          ok: false,
          error: r.data?.error || "Live Q&A gagal (" + r.status + ")",
          answer: "",
          sources: [],
        };
      }
      return {
        ok: true,
        answer: String(r.data?.answer || "").trim(),
        sources: Array.isArray(r.data?.sources) ? r.data.sources : [],
      };
    } catch (err) {
      return {
        ok: false,
        error: String((err && err.message) || err || "Live Q&A gagal"),
        answer: "",
        sources: [],
      };
    }
  });

  // ---- PM-05: Focus Timer sync to PostgreSQL (/api/time-entries) ----
  ipcMain.handle("pill:focus-timer", async (e, payload) => {
    if (!isTrustedPillSender(e)) {
      return { ok: false, error: "unauthorized" };
    }
    try {
      const action = typeof payload?.action === "string" ? payload.action.trim().toLowerCase() : "log";
      const taskId = typeof payload?.taskId === "string" && payload.taskId.trim() ? payload.taskId.trim() : undefined;
      const projectId =
        typeof payload?.projectId === "string" && payload.projectId.trim() ? payload.projectId.trim() : undefined;
      const durationSec = Math.round(Number(payload?.durationSec) || 0);
      const note = typeof payload?.note === "string" && payload.note.trim() ? payload.note.trim().slice(0, 500) : undefined;
      const entryId = typeof payload?.id === "string" && payload.id.trim() ? payload.id.trim() : undefined;

      const ck = await cookieHeader();
      if (!ck) {
        if ((action === "stop" || action === "log") && durationSec > 0) {
          localStore.queuePendingOp("focus-timer", { taskId, projectId, durationSec, note });
          return { ok: true, offline: true, queued: true, durationSec };
        }
        return { ok: true, offline: true };
      }

      if (action === "status") {
        const r = await apiJalan("/api/time-entries", {}, 8000);
        if (r.ok) return { ok: true, ...r.data };
        return { ok: false, error: r.data?.error || "HTTP " + r.status };
      }

      if (action === "start") {
        const r = await apiJalan(
          "/api/time-entries",
          {
            method: "POST",
            body: JSON.stringify({ action: "start", taskId, projectId, note }),
          },
          10000
        );
        if (r.ok) return { ok: true, ...r.data };
        return { ok: false, error: r.data?.error || "HTTP " + r.status };
      }

      if (action === "stop") {
        const r = await apiJalan(
          "/api/time-entries",
          {
            method: "PATCH",
            body: JSON.stringify({ ...(entryId ? { id: entryId } : {}), ...(note !== undefined ? { note } : {}) }),
          },
          10000
        );
        if (r.ok) return { ok: true, ...r.data };
        if (r.status === 404 && durationSec > 0) {
          const rLog = await apiJalan(
            "/api/time-entries",
            {
              method: "POST",
              body: JSON.stringify({ durationSec, taskId, projectId, note }),
            },
            10000
          );
          if (rLog.ok) return { ok: true, ...rLog.data, durationSec };
          return { ok: false, error: rLog.data?.error || "HTTP " + rLog.status };
        }
        return { ok: false, error: r.data?.error || "HTTP " + r.status };
      }

      if (durationSec <= 0) {
        return { ok: false, error: "durationSec harus > 0" };
      }
      const r = await apiJalan(
        "/api/time-entries",
        {
          method: "POST",
          body: JSON.stringify({ durationSec, taskId, projectId, note }),
        },
        10000
      );
      if (r.ok) return { ok: true, ...r.data, durationSec };
      return { ok: false, error: r.data?.error || "HTTP " + r.status };
    } catch (err) {
      const durationSec = Math.round(Number(payload?.durationSec) || 0);
      const action = typeof payload?.action === "string" ? payload.action.trim().toLowerCase() : "log";
      if ((action === "stop" || action === "log") && durationSec > 0) {
        localStore.queuePendingOp("focus-timer", {
          taskId: payload?.taskId || undefined,
          projectId: payload?.projectId || undefined,
          durationSec,
          note: payload?.note || undefined,
        });
        return { ok: true, offline: true, queued: true, durationSec };
      }
      return { ok: false, error: String((err && err.message) || err) };
    }
  });

  function pushGcalCreatedItems(createdEvents = [], createdTasks = []) {
    try {
      const gcalMgr = getGcal();
      for (const ev of createdEvents) {
        if (ev?.title && ev?.dueDate) {
          gcalMgr.tambahEventKeOAuth({ title: ev.title, when: String(ev.dueDate) }).catch(() => {});
        }
      }
      for (const t of createdTasks) {
        if (t?.title && t?.dueDate) {
          gcalMgr.tambahEventKeOAuth({ title: t.title, when: String(t.dueDate) }).catch(() => {});
        }
      }
    } catch {}
  }

  function mergeUniqueById(baseList = [], extraList = []) {
    const seen = new Set(baseList.map((it) => it && it.id).filter(Boolean));
    const merged = [...baseList];
    for (const item of extraList) {
      if (!item || (item.id && seen.has(item.id))) continue;
      if (item.id) seen.add(item.id);
      merged.push(item);
    }
    return merged;
  }

  function mergeMonthItems(hari = {}, localHari = {}) {
    const out = { ...hari };
    for (const [tgl, obj] of Object.entries(localHari)) {
      const cur = out[tgl] || { tugas: [], acara: [] };
      out[tgl] = {
        ...cur,
        tugas: mergeUniqueById(cur.tugas || [], obj.tugas || []),
        acara: mergeUniqueById(cur.acara || [], obj.acara || []),
      };
    }
    return out;
  }

  async function postMeetingMultipart(
    ck,
    { buf, fileName, meetingId, transcript, segments, duration, sourceTitle, mode, lang, projectId, momStyle }
  ) {
    const form = new FormData();
    if (buf && buf.length > 0) {
      form.append("audio", new Blob([buf], { type: "audio/webm" }), fileName || `${meetingId}.webm`);
    }
    form.append("meetingId", meetingId);
    form.append("transcript", transcript);
    form.append("segments", JSON.stringify(Array.isArray(segments) ? segments : []));
    form.append("duration", String(Number(duration) || 0));
    if (sourceTitle) form.append("sourceTitle", sourceTitle);
    form.append("mode", mode === "online" ? "online" : "offline");
    form.append("lang", lang === "en" ? "en" : "id");
    form.append("momStyle", normalizeMomStyle(momStyle));
    if (typeof projectId === "string" && projectId.trim()) {
      form.append("projectId", projectId.trim());
    }
    form.append("autoCreate", "true");

    const r = await fetch(APP_URL + "/api/meeting", {
      method: "POST",
      headers: { Cookie: ck },
      body: form,
      cache: "no-store",
      signal: AbortSignal.timeout(60000),
    });
    const data = await r.json().catch(() => ({}));
    return { ok: r.ok, status: r.status, data };
  }

  function sanitizeHighlightsInput(rawList) {
    if (!Array.isArray(rawList)) return [];
    return rawList
      .slice(0, 50)
      .map((h) => {
        if (!h || typeof h !== "object") return null;
        const sec = Number.isFinite(Number(h.sec)) && Number(h.sec) >= 0 ? Math.round(Number(h.sec) * 1000) / 1000 : 0;
        const tag = typeof h.tag === "string" && h.tag.trim() ? h.tag.trim().slice(0, 40) : "Highlight";
        const note = typeof h.note === "string" ? h.note.trim().slice(0, 500) : "";
        const imageDataUrl =
          typeof h.imageDataUrl === "string" &&
          h.imageDataUrl.startsWith("data:image/") &&
          h.imageDataUrl.length <= MAX_SLIDE_DATAURL_LEN
            ? h.imageDataUrl
            : undefined;
        return { sec, tag, note, ...(imageDataUrl ? { imageDataUrl } : {}) };
      })
      .filter(Boolean);
  }

  async function uploadMeetingHighlights(targetMeetingId, highlights = []) {
    if (!targetMeetingId || !Array.isArray(highlights) || highlights.length === 0) return 0;
    let uploaded = 0;
    for (const hl of highlights) {
      try {
        const patchRes = await apiJalan(
          "/api/meeting/" + encodeURIComponent(targetMeetingId),
          {
            method: "PATCH",
            body: JSON.stringify({
              action: "add_highlight",
              sec: hl.sec,
              tag: hl.tag,
              note: hl.note,
              ...(hl.imageDataUrl ? { imageDataUrl: hl.imageDataUrl } : {}),
            }),
          },
          20000
        );
        if (patchRes.ok) uploaded++;
      } catch (err) {
        log("PATCH highlight gagal (" + targetMeetingId + "): " + (err && err.message ? err.message : err));
      }
    }
    return uploaded;
  }

  async function syncPendingOps() {
    if (syncingLocal) return { ok: false, busy: true };
    const ops = localStore.getPendingOps();
    if (!ops.length) return { ok: true, synced: 0, remaining: 0 };
    const ck = await cookieHeader();
    if (!ck) return { ok: false, reason: "no-auth", synced: 0, remaining: ops.length };

    syncingLocal = true;
    let syncedCount = 0;
    const localIdToRemoteId = new Map();

    try {
      // Pastikan Main App aktif & cookie sesi valid sebelum mengirim antrean.
      const ping = await fetch(APP_URL + "/api/prefs", {
        headers: { Cookie: ck },
        cache: "no-store",
        signal: AbortSignal.timeout(3000),
      }).catch(() => null);
      if (!ping || !ping.ok) {
        return { ok: false, reason: ping ? "http-" + ping.status : "unreachable", synced: 0, remaining: ops.length };
      }

      for (const op of ops) {
        let res = null;
        try {
          if (op.kind === "quick-add") {
            res = await apiJalan(
              "/api/quick-add",
              { method: "POST", body: JSON.stringify({ transcript: op.payload?.transcript || "" }) },
              60000
            );
          } else if (op.kind === "create") {
            res = await apiJalan(
              "/api/pill/create",
              { method: "POST", body: JSON.stringify(op.payload || {}) },
              15000
            );
            const localId = Array.isArray(op.localItemIds) ? op.localItemIds[0] : null;
            if (res.ok && localId && res.data?.id) {
              localIdToRemoteId.set(localId, res.data.id);
              const localItem = localStore.getItemById(localId);
              if (localItem && localItem.status === "DONE") {
                await apiJalan(
                  "/api/pill/task",
                  { method: "PATCH", body: JSON.stringify({ id: res.data.id, status: "DONE" }) },
                  10000
                ).catch(() => {});
              }
            }
          } else if (op.kind === "task") {
            const rawId = op.payload?.id;
            const targetId = localIdToRemoteId.get(rawId) || rawId;
            if (!targetId || String(targetId).startsWith("local-")) {
              localStore.markSynced(op.id, { skippedLocal: true });
              syncedCount++;
              continue;
            }
            res = op.payload?.hapus
              ? await apiJalan("/api/pill/task?id=" + encodeURIComponent(targetId), { method: "DELETE" }, 10000)
              : await apiJalan(
                  "/api/pill/task",
                  {
                    method: "PATCH",
                    body: JSON.stringify({ id: targetId, status: op.payload?.selesai ? "DONE" : "TODO" }),
                  },
                  10000
                );
            if (res && res.status === 404) {
              localStore.markSynced(op.id, { missingRemote: true });
              syncedCount++;
              continue;
            }
          } else if (op.kind === "meeting") {
            const p = op.payload || {};
            const audio = p.audioExt ? localStore.getMeetingAudioBuffer(p.meetingId, p.audioExt) : null;
            if (audio && audio.buf) {
              res = await postMeetingMultipart(ck, {
                buf: audio.buf,
                fileName: audio.fileName,
                meetingId: p.meetingId,
                transcript: p.transcript || "",
                segments: p.segments || [],
                duration: p.duration || 0,
                sourceTitle: p.sourceTitle || "",
                mode: p.mode || "offline",
                lang: p.lang || "id",
                projectId: p.projectId || undefined,
                momStyle: p.momStyle || "formal",
              });
            } else {
              const { highlights: _hl, ...restPayload } = p;
              res = await apiJalan("/api/meeting", { method: "POST", body: JSON.stringify(restPayload) }, 60000);
            }
            if (res && res.ok && Array.isArray(p.highlights) && p.highlights.length > 0) {
              const createdMid = res.data?.meetingId || res.data?.id || p.meetingId;
              await uploadMeetingHighlights(createdMid, sanitizeHighlightsInput(p.highlights));
            }
          } else if (op.kind === "focus-timer") {
            const fp = op.payload || {};
            if (Number(fp.durationSec) > 0) {
              res = await apiJalan(
                "/api/time-entries",
                {
                  method: "POST",
                  body: JSON.stringify({
                    durationSec: Math.round(Number(fp.durationSec)),
                    taskId: fp.taskId || undefined,
                    projectId: fp.projectId || undefined,
                    note: fp.note || undefined,
                  }),
                },
                10000
              );
            } else {
              localStore.markSynced(op.id, { skippedZeroDuration: true });
              continue;
            }
          } else {
            localStore.markSynced(op.id, { skippedUnknown: true });
            continue;
          }
        } catch (err) {
          log("LOCAL_SYNC error (" + op.kind + "): " + (err && err.message ? err.message : err));
          break;
        }

        if (res && res.ok) {
          localStore.markSynced(op.id, res.data);
          syncedCount++;
        } else if (res && res.status >= 400 && res.status < 500 && res.status !== 401 && res.status !== 429) {
          log("LOCAL_SYNC drop invalid op " + op.kind + " HTTP " + res.status);
          localStore.markSynced(op.id, { droppedStatus: res.status });
        } else {
          break;
        }
      }

      const remaining = localStore.getPendingOps().length;
      if (syncedCount > 0) {
        log("LOCAL_SYNC synced=" + syncedCount + " remaining=" + remaining);
        if (expanded) sendPill("pill:state", true);
        sendPill("pill:synced", { synced: syncedCount, remaining });
      }
      return { ok: true, synced: syncedCount, remaining };
    } finally {
      syncingLocal = false;
    }
  }

  ipcMain.handle("local:sync", () => syncPendingOps());
  ipcMain.handle("local:meetings", () => localStore.getLocalMeetings());

  ipcMain.handle("voice:add", async (_e, bytes) => {
    try {
      const buf = Buffer.from(bytes);
      if (buf.length < 1000) return { error: "rekaman terlalu pendek (" + buf.length + " byte)" };

      const dgLang = prefs.lang === "id" ? "multi" : "en";
      const dgKey = env("DEEPGRAM_API_KEY") || env("NEXT_PUBLIC_DEEPGRAM_API_KEY");
      const geminiKey = env("GEMINI_API_KEY");
      const stt = await transcribeDetailed(buf, dgLang, dgKey, geminiKey, getSttOptions());
      const transcript = (stt.transcript || "").trim();
      if (!transcript) {
        try { fs.writeFileSync(path.join(app.getPath("temp"), "lockin-last.webm"), buf); } catch {}
        return { error: "tak ada suara terdeteksi (" + Math.round(buf.length / 1024) + " KB)" };
      }

      const ck = await cookieHeader();
      if (ck) {
        try {
          const r = await apiJalan("/api/quick-add", {
            method: "POST",
            body: JSON.stringify({ transcript }),
          }, 60000);
          if (r.ok) {
            return { transcript, message: r.data.message, created: r.data.created || [] };
          }
          if (r.status !== 401 && r.status < 500) {
            return { error: r.data?.error || "gagal simpan (" + r.status + ")", transcript };
          }
        } catch {}
      }

      return await localStore.processVoiceOffline(transcript, {
        geminiKey,
        lang: prefs.lang === "id" ? "id" : "en",
      });
    } catch (e) {
      log("VOICE ERROR " + String((e && e.stack) || e).slice(0, 300));
      return { error: String((e && e.message) || e) };
    }
  });

  ipcMain.handle("pill:meeting", async (e, data, meta) => {
    if (!isTrustedPillSender(e)) {
      return { ok: false, error: "unauthorized" };
    }
    try {
      const buf = Buffer.from(data);
      if (buf.length < 4000) return { error: "rekaman terlalu pendek" };
      const reqLang = meta?.lang === "en" ? "en" : meta?.lang === "id" ? "id" : (prefs.lang === "id" ? "id" : "en");
      const dgLang = meta?.lang && ["id", "en", "multi"].includes(meta.lang) ? meta.lang : "multi";
      const mode = meta?.mode === "online" ? "online" : "offline";
      const sourceTitle = typeof meta?.sourceTitle === "string" ? meta.sourceTitle : "";
      const projectId =
        typeof meta?.projectId === "string" && meta.projectId.trim() ? meta.projectId.trim() : undefined;
      const momStyle = normalizeMomStyle(meta?.momStyle);
      const highlights = sanitizeHighlightsInput(meta?.highlights);
      const dgKey = env("DEEPGRAM_API_KEY") || env("NEXT_PUBLIC_DEEPGRAM_API_KEY");
      const geminiKey = env("GEMINI_API_KEY");

      const stt = await transcribeDetailed(buf, dgLang, dgKey, geminiKey, getSttOptions());
      const transcript = (stt.transcript || "").trim();
      if (!transcript || transcript.length < 15) return { error: "suara tidak terbaca, coba lagi" };

      const meetingId = crypto.randomUUID();
      const ck = await cookieHeader();
      if (ck) {
        try {
          const r = await postMeetingMultipart(ck, {
            buf,
            fileName: `${meetingId}.webm`,
            meetingId,
            transcript,
            segments: stt.segments,
            duration: stt.duration,
            sourceTitle,
            mode,
            lang: reqLang,
            projectId,
            momStyle,
          });
          if (r.ok) {
            const finalMeetingId = r.data.meetingId || r.data.id || meetingId;
            let uploadedHighlights = 0;
            if (highlights.length > 0) {
              uploadedHighlights = await uploadMeetingHighlights(finalMeetingId, highlights);
            }
            activeMeetingSourceId = null;
            const createdEvents = Array.isArray(r.data?.createdEvents) ? r.data.createdEvents : [];
            const createdTasks = Array.isArray(r.data?.createdTasks) ? r.data.createdTasks : [];
            pushGcalCreatedItems(createdEvents, createdTasks);
            return {
              noteId: r.data.noteId,
              meetingId: finalMeetingId,
              title: r.data.title,
              summary: r.data.summary,
              transcript: r.data.transcript || transcript,
              mode: r.data.mode || mode,
              momStyle: r.data.momStyle || momStyle,
              projectId: r.data.projectId ?? projectId ?? null,
              highlightsCount: uploadedHighlights,
              duration: r.data.duration ?? stt.duration,
              audioUrl: r.data.audioUrl || "",
              segments: Array.isArray(r.data.segments) ? r.data.segments : stt.segments,
              createdTasks,
              createdEvents,
            };
          }
          if (r.status !== 401 && r.status < 500) {
            return { error: r.data?.error || "gagal (" + r.status + ")" };
          }
        } catch {}
      }

      activeMeetingSourceId = null;
      const localRes = await localStore.saveStandaloneMeeting({
        audioBuf: buf,
        audioExt: "webm",
        transcript,
        segments: stt.segments,
        duration: stt.duration,
        sourceTitle,
        mode,
        lang: reqLang,
        geminiKey: env("GEMINI_API_KEY"),
        meetingId,
        projectId: projectId || null,
        momStyle,
        highlights,
      });
      pushGcalCreatedItems(localRes.createdEvents, localRes.createdTasks);
      return { ...localRes, highlightsCount: highlights.length };
    } catch (err) {
      return { error: String((err && err.message) || err) };
    }
  });

  function readSyncedProjectsFallback() {
    try {
      if (fs.existsSync(SHARED_PREFS_PATH)) {
        const raw = JSON.parse(fs.readFileSync(SHARED_PREFS_PATH, "utf8"));
        if (Array.isArray(raw?.projects)) {
          return raw.projects
            .filter((p) => p && typeof p.id === "string" && typeof p.name === "string")
            .map((p) => ({ id: p.id, name: p.name, color: p.color || "#6ecbd1" }));
        }
      }
    } catch {}
    return [];
  }

  ipcMain.handle("island:data", async () => {
    const hariIni = formatLocalDate(new Date());
    const localToday = localStore.getLocalItemsForToday(hariIni);
    const pendingSyncCount = localStore.getPendingOps().length;
    const syncedProjects = readSyncedProjectsFallback();
    const ck = await cookieHeader();

    if (ck) {
      try {
        const r = await fetch(APP_URL + "/api/island", {
          headers: { Cookie: ck },
          cache: "no-store",
          signal: AbortSignal.timeout(5000),
        });
        if (r.ok) {
          const data = await r.json();
          data.todayTasks = mergeUniqueById(data.todayTasks || [], localToday.todayTasks);
          data.todayEvents = mergeUniqueById(data.todayEvents || [], localToday.todayEvents);
          data.overdue = mergeUniqueById(data.overdue || [], localToday.overdue);
          data.overdueCount = Math.max(Number(data.overdueCount || 0), data.overdue.length);
          data.noDate = mergeUniqueById(data.noDate || [], localToday.noDate);
          data.pendingSyncCount = pendingSyncCount;

          const projectMap = new Map();
          for (const p of [...(Array.isArray(data.projects) ? data.projects : []), ...syncedProjects]) {
            if (p && typeof p.id === "string" && typeof p.name === "string" && !projectMap.has(p.id)) {
              projectMap.set(p.id, { id: p.id, name: p.name, color: p.color || "#6ecbd1" });
            }
          }

          try {
            const tr = await apiJalan("/api/time-entries", {}, 3500);
            if (tr.ok && tr.data) {
              data.focusTimer = {
                todayFocusSec: Number(tr.data.todayFocusSec) || 0,
                weekFocusSec: Number(tr.data.weekFocusSec) || 0,
                activeElapsedSec: Number(tr.data.activeElapsedSec) || 0,
                activeTimer: tr.data.activeTimer || null,
              };
              const teProjects = [];
              if (tr.data.activeTimer && tr.data.activeTimer.project) {
                teProjects.push(tr.data.activeTimer.project);
              }
              if (Array.isArray(tr.data.recentEntries)) {
                for (const ent of tr.data.recentEntries) {
                  if (ent && ent.project) teProjects.push(ent.project);
                }
              }
              for (const p of teProjects) {
                if (p && typeof p.id === "string" && typeof p.name === "string" && !projectMap.has(p.id)) {
                  projectMap.set(p.id, { id: p.id, name: p.name, color: p.color || "#6ecbd1" });
                }
              }
            }
          } catch {}

          data.projects = Array.from(projectMap.values());

          try {
            const tglRef = formatLocalDate(data?.now ? new Date(data.now) : new Date());
            const g = await getGcal().ambilDataBulanGabungan(tglRef.slice(0, 7), false);
            const gh = (g.petaHari && g.petaHari[tglRef]) || { acara: [], libur: [] };
            data.todayEvents = [...(data.todayEvents || []), ...(gh.acara || [])];
            data.todayHolidays = gh.libur || [];
            data.gcal = getGcal().statusRingkas();
          } catch {}
          return data;
        }
      } catch {}
    }

    // Offline / Main App tertutup / belum login: gabungkan tugas & acara lokal + Google Calendar
    let gh = { acara: [], libur: [] };
    let gcalStatus = null;
    try {
      const g = await getGcal().ambilDataBulanGabungan(hariIni.slice(0, 7), false);
      gh = (g.petaHari && g.petaHari[hariIni]) || { acara: [], libur: [] };
      gcalStatus = getGcal().statusRingkas();
    } catch {}
    return {
      todayTasks: localToday.todayTasks,
      todayEvents: [...localToday.todayEvents, ...(gh.acara || [])],
      todayHolidays: gh.libur || [],
      overdue: localToday.overdue,
      overdueCount: localToday.overdue.length,
      noDate: localToday.noDate,
      projects: syncedProjects,
      gcal: gcalStatus,
      pendingSyncCount,
      offline: true,
    };
  });

  ipcMain.handle("pill:create", async (_e, isi) => {
    try {
      const ck = await cookieHeader();
      if (ck) {
        try {
          const r = await apiJalan("/api/pill/create", { method: "POST", body: JSON.stringify(isi) });
          if (r.ok) {
            try {
              const when = isi?.when || isi?.at;
              if (when) getGcal().tambahEventKeOAuth({ title: isi?.title, when: String(when) }).catch(() => {});
            } catch {}
            return { ok: true, ...r.data };
          }
          if (r.status !== 401 && r.status < 500) {
            return { error: r.data?.error || "gagal (" + r.status + ")" };
          }
        } catch {}
      }

      const { item } = localStore.createLocalItem(isi, { queueOp: true });
      try {
        if (item.dueDate) {
          getGcal().tambahEventKeOAuth({ title: item.title, when: String(item.dueDate) }).catch(() => {});
        }
      } catch {}
      return { ok: true, id: item.id, title: item.title, type: item.type, at: item.dueDate, offline: true };
    } catch (e) {
      return { error: String((e && e.message) || e) };
    }
  });

  ipcMain.handle("pill:ask", async (_e, teks) => {
    try {
      const transcript = String(teks || "").trim();
      if (!transcript) return { error: "teks kosong" };
      const ck = await cookieHeader();
      if (ck) {
        try {
          const r = await apiJalan("/api/quick-add", {
            method: "POST",
            body: JSON.stringify({ transcript }),
          }, 60000);
          if (r.ok) return { transcript, ...r.data };
          if (r.status !== 401 && r.status < 500) {
            return { error: r.data?.error || "gagal (" + r.status + ")" };
          }
        } catch {}
      }

      // Tanpa sesi dan tanpa akun yang pernah login: jangan menulis ke antrean
      // lokal, karena datanya tidak akan pernah terkirim ke akun mana pun.
      if (!userAktif) {
        return { error: "Belum login ke LockIn. Buka aplikasi utama lalu masuk dulu." };
      }

      return await localStore.processVoiceOffline(transcript, {
        geminiKey: env("GEMINI_API_KEY"),
        lang: prefs.lang,
      });
    } catch (e) {
      return { error: String((e && e.message) || e) };
    }
  });

  ipcMain.handle("pill:notif", async (_e, tandai) => {
    let remote = { rows: [], belum: 0, offline: true };
    try {
      if (tandai) {
        await apiJalan("/api/pill/notif", { method: "POST", body: "{}" }, 5000);
        recentSysNotifs = recentSysNotifs.map((n) => ({ ...n, read: true }));
      }
      const r = await apiJalan("/api/pill/notif", {}, 5000);
      if (r.ok && r.data) {
        remote = r.data;
      }
    } catch {}

    const remoteRows = Array.isArray(remote.rows) ? remote.rows : [];
    const mergedRows = [...recentSysNotifs, ...remoteRows].slice(0, 30);
    const sysUnread = recentSysNotifs.filter((n) => !n.read).length;
    const belum = Number(remote.belum || 0) + sysUnread;
    if (mergedRows.length > 0 || !remote.offline) {
      return { ok: true, rows: mergedRows, belum, offline: false };
    }
    return { rows: [], belum: 0, offline: true };
  });

  ipcMain.handle("pill:task", async (_e, isi) => {
    try {
      const { id, hapus, selesai } = isi || {};
      if (!id) return { error: "id kosong" };

      if (String(id).startsWith("local-")) {
        if (hapus) {
          const res = localStore.deleteLocalTask(id);
          return { ok: res.ok, offline: true };
        }
        const existing = localStore.getItemById(id);
        const updated = localStore.updateLocalTask(id, { status: selesai ? "DONE" : "TODO" });
        if (existing && existing.remoteId) {
          localStore.queuePendingOp("task", { id: existing.remoteId, hapus: false, selesai: !!selesai });
        }
        return { ok: !!updated, offline: true };
      }

      const ck = await cookieHeader();
      if (ck) {
        try {
          const r = hapus
            ? await apiJalan("/api/pill/task?id=" + encodeURIComponent(id), { method: "DELETE" })
            : await apiJalan("/api/pill/task", {
                method: "PATCH",
                body: JSON.stringify({ id, status: selesai ? "DONE" : "TODO" }),
              });
          if (r.ok) return { ok: true };
          if (r.status !== 401 && r.status < 500) {
            return { error: r.data?.error || "gagal (" + r.status + ")" };
          }
        } catch {}
      }

      localStore.queuePendingOp("task", { id, hapus: !!hapus, selesai: !!selesai });
      return { ok: true, offline: true, queued: true };
    } catch (e) {
      return { error: String((e && e.message) || e) };
    }
  });

  ipcMain.handle("pill:month", async (_e, ym) => {
    const fallbackYm = (ym && /^\d{4}-\d{2}$/.test(ym)) ? ym : formatLocalDate().slice(0, 7);
    const localMonth = localStore.getLocalItemsForMonth(fallbackYm);
    const ck = await cookieHeader();

    if (ck) {
      try {
        const r = await apiJalan("/api/pill/month?ym=" + encodeURIComponent(ym || ""), {}, 5000);
        if (r.ok) {
          const data = r.data || {};
          data.hari = mergeMonthItems(data.hari || {}, localMonth.hari);
          try {
            const target = data.ym || fallbackYm;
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
        }
      } catch {}
    }

    let hari = mergeMonthItems({}, localMonth.hari);
    let semuaLibur = [];
    let gcalStatus = null;
    try {
      const g = await getGcal().ambilDataBulanGabungan(fallbackYm, false);
      for (const [tgl, obj] of Object.entries(g.petaHari || {})) {
        const ada = hari[tgl] || { tugas: [], acara: [] };
        hari[tgl] = {
          tugas: ada.tugas || [],
          acara: [...(ada.acara || []), ...(obj.acara || [])],
          libur: obj.libur || [],
        };
      }
      semuaLibur = g.semuaLibur || [];
      gcalStatus = getGcal().statusRingkas();
    } catch {}
    return { ym: fallbackYm, hari, semuaLibur, gcal: gcalStatus, offline: true };
  });

  // ---- Musik & Lirik ----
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

  const cacheLirik = new Map();
  function bersihkanJudul(s) {
    return String(s || "")
      .replace(/\[[^\]]*(official|lyric|video|audio|mv|visualizer|hd|4k|hq|live)[^\]]*\]/gi, "")
      .replace(/\([^)]*(official|lyric|video|audio|mv|visualizer|hd|4k|hq|feat\.?|ft\.?)[^)]*\)/gi, "")
      .replace(/\s*\|\s*.*$/g, "")
      .replace(/\s+-\s+(official\s+)?(music\s+|lyric\s+)?video.*$/gi, "")
      .replace(/\s+(feat\.?|ft\.?)\s+.*$/gi, "")
      .replace(/\s{2,}/g, " ")
      .trim();
  }
  function bersihkanArtis(s) {
    return String(s || "")
      .replace(/\s*-\s*Topic$/i, "")
      .replace(/VEVO$/i, "")
      .replace(/\s*(,|&| x | feat\.?| ft\.?).*$/i, "")
      .replace(/^\./, "")
      .trim();
  }
  function normKata(s) {
    return String(s || "")
      .normalize("NFD")
      .replace(/[\u0300-\u036f]/g, "")
      .toLowerCase()
      .replace(/[^a-z0-9\s]/g, " ")
      .replace(/\s+/g, " ")
      .trim();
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
        let terbaik = null;
        let skorMax = -999;
        for (const it of daftar) {
          let skor = 0;
          const itJ = normKata(it.trackName);
          const itA = normKata(it.artistName);
          if (it.syncedLyrics) skor += 55;
          else if (it.plainLyrics) skor += 12;
          if (itJ === targetJ) skor += 40;
          else if (itJ.includes(targetJ) || targetJ.includes(itJ)) skor += 22;
          if (targetA) {
            if (itA === targetA || itA.includes(targetA) || targetA.includes(itA)) skor += 30;
            else skor -= 12;
          }
          if (durasi > 15 && it.duration > 0) {
            const sel = Math.abs(it.duration - durasi);
            if (sel <= 3) skor += 30;
            else if (sel <= 8) skor += 18;
            else if (sel <= 18) skor += 5;
            else if (sel > 35) skor -= 25;
          }
          if (skor > skorMax) {
            skorMax = skor;
            terbaik = it;
          }
        }
        if (terbaik && skorMax >= 45) return simpan(terbaik);
      }
    } catch {}

    return simpan(null);
  });

  // ---- Google Calendar & Prefs IPC ----
  ipcMain.handle("gcal:status", () => getGcal().statusRingkas());
  ipcMain.handle("gcal:save", (_e, cfg) => getGcal().perbaruiSetelan(cfg || {}));
  ipcMain.handle("gcal:login", () => getGcal().loginOAuth(shell));
  ipcMain.handle("gcal:logout", () => getGcal().putuskanOAuth());
  ipcMain.handle("gcal:sync", (_e, ym) => getGcal().sinkronSekarang(ym));

  ipcMain.handle("prefs:get", () => currentMergedPrefs());
  ipcMain.handle("prefs:set", (_e, isi) => {
    const prevYield = !!prefs.yieldFullscreen;
    const baru = { ...prefs, ...(isi || {}) };
    baru.mode = ["kecil", "sedang", "besar"].includes(baru.mode) ? baru.mode : "sedang";
    baru.align = ["kiri", "tengah", "kanan"].includes(baru.align) ? baru.align : "tengah";
    baru.scale = Math.min(1.5, Math.max(0.75, Number(baru.scale) || 1));
    baru.lyricsOffset = Math.min(3, Math.max(-3, Number(baru.lyricsOffset) || 0));
    baru.lang = ["id", "en"].includes(baru.lang) ? baru.lang : "en";
    prefs = baru;
    simpanPrefs();
    if (isi && (isi.lang === "id" || isi.lang === "en")) {
      updateSharedPrefs({ lang: isi.lang });
      refreshIslandTrayMenu();
    }
    if (isi && isi.hotkey && isi.hotkey !== hotkeyAktif) daftarkanHotkey(isi.hotkey);
    if (prevYield && !prefs.yieldFullscreen && disembunyikanFullscreen) {
      disembunyikanFullscreen = false;
      if (pillWindow && !pillWindow.isDestroyed() && shouldStayVisible()) {
        pillWindow.showInactive();
        pillWindow.setAlwaysOnTop(true, "screen-saver");
      }
    }
    terapkanPrefs();
    return currentMergedPrefs();
  });

  // ---- App Lifecycle ----
  app.on("second-instance", () => {
    hiddenByUser = false;
    if (pillWindow && !pillWindow.isDestroyed()) {
      pillWindow.show();
      pillWindow.setAlwaysOnTop(true, "screen-saver");
    } else {
      createPill();
    }
  });

  let notifBelumTerakhir = -1;
  const intervals = [];

  app.whenReady().then(() => {
    try {
      writeIslandPid();
      startDaemon();
      try { getGcal(); } catch (e) { log("GCAL init gagal: " + e.message); }
      startWatchingSharedPrefs();
      createIslandTray();

      let appOrigin = "";
      try { appOrigin = new URL(APP_URL).origin; } catch {}
      session.defaultSession.setPermissionRequestHandler((wc, permission, cb) => {
        const url = (wc && wc.getURL && wc.getURL()) || "";
        let reqOrigin = "";
        try { reqOrigin = new URL(url).origin; } catch {}
        const dariKita = isExactPillUrl(url) || (!!appOrigin && reqOrigin === appOrigin);
        if (!dariKita) return cb(false);
        cb(permission === "media" || permission === "audioCapture" || permission === "display-capture");
      });

      session.defaultSession.setDisplayMediaRequestHandler(
        async (_req, cb) => {
          try {
            const fresh = pickedMeetingSourceId && (Date.now() - pickedMeetingSourceAt < 60000);
            if (!fresh) {
              pickedMeetingSourceId = null;
              pickedMeetingSourceAt = 0;
              return cb({});
            }
            const sources = await desktopCapturer.getSources({ types: ["window", "screen"] });
            const chosen = sources.find((s) => s.id === pickedMeetingSourceId);
            pickedMeetingSourceId = null;
            pickedMeetingSourceAt = 0;
            if (!chosen) return cb({});
            cb({ video: chosen, audio: "loopback" });
          } catch (e) {
            log("displayMedia error: " + e.message);
            cb({});
          }
        },
        { useSystemPicker: false }
      );

      createPill();
      daftarkanHotkey(prefs.hotkey);
      setTimeout(cekPillAktif, 3000);

      const reClampPill = () => {
        if (!pillWindow || pillWindow.isDestroyed()) return;
        const { w, h } = ukuranJendela();
        try { pillWindow.setBounds(clampBounds(w, h)); } catch {}
        if (shouldStayVisible()) {
          try { pillWindow.setAlwaysOnTop(true, "screen-saver"); } catch {}
        }
      };
      screen.on("display-metrics-changed", reClampPill);
      screen.on("display-added", reClampPill);
      screen.on("display-removed", reClampPill);

      const restorePillAfterWake = () => {
        reClampPill();
        if (pillWindow && !pillWindow.isDestroyed() && shouldStayVisible()) {
          try {
            pillWindow.showInactive();
            pillWindow.setAlwaysOnTop(true, "screen-saver");
            pillWindow.setVisibleOnAllWorkspaces(true, { visibleOnFullScreen: true });
          } catch {}
        }
      };
      powerMonitor.on("resume", restorePillAfterWake);
      powerMonitor.on("unlock-screen", restorePillAfterWake);

      // Light 8s anti-disappear z-order assert
      intervals.push(
        setInterval(() => {
          if (!pillWindow || pillWindow.isDestroyed()) return;
          if (shouldStayVisible()) {
            try {
              if (!pillWindow.isVisible()) pillWindow.showInactive();
              pillWindow.setAlwaysOnTop(true, "screen-saver");
              pillWindow.setVisibleOnAllWorkspaces(true, { visibleOnFullScreen: true });
            } catch {}
          }
        }, 8000)
      );

      intervals.push(setInterval(cekFullscreen, 5000));
      intervals.push(setInterval(cekPillAktif, 20000));
      setTimeout(() => { syncPendingOps().catch(() => {}); }, 4000);
      intervals.push(setInterval(() => { syncPendingOps().catch(() => {}); }, 20000));
      intervals.push(
        setInterval(async () => {
          try {
            const d = await callDaemon({ op: "notifs" }, 2500);
            if (!d || !d.ok || !Array.isArray(d.items)) return;
            if (!sysNotifSeeded) {
              for (const it of d.items) {
                seenSysNotifIds.add(it.id);
              }
              recentSysNotifs = [...d.items]
                .reverse()
                .filter((it) => !/lockin/i.test(String(it.app || "")))
                .slice(0, 15)
                .map((it) => ({
                  id: "sys-" + it.id,
                  title: it.app ? (it.title ? `${it.app} · ${it.title}` : it.app) : it.title || "Notification",
                  body: it.body || "",
                  read: true,
                  system: true,
                  ts: it.ts || Date.now(),
                }));
              sysNotifSeeded = true;
              return;
            }
            for (const it of d.items) {
              if (seenSysNotifIds.has(it.id)) continue;
              seenSysNotifIds.add(it.id);
              if (/lockin/i.test(String(it.app || ""))) continue;
              const toastItem = {
                id: "sys-" + it.id,
                title: it.app ? (it.title ? `${it.app} · ${it.title}` : it.app) : it.title || "Notification",
                body: it.body || "",
                read: false,
                system: true,
                ts: it.ts || Date.now(),
              };
              recentSysNotifs = [toastItem, ...recentSysNotifs].slice(0, 20);
              if (pillWindow && !pillWindow.isDestroyed() && !expanded) {
                sendPill("pill:toast", {
                  title: toastItem.title,
                  body: toastItem.body || it.title || "",
                  time: "",
                });
              }
            }
          } catch {}
        }, 3500)
      );
      intervals.push(
        setInterval(async () => {
          try {
            const r = await apiJalan("/api/pill/notif", {}, 5000);
            if (!r.ok) return;
            const belum = Number(r.data?.belum || 0);
            if (notifBelumTerakhir >= 0 && belum > notifBelumTerakhir && pillWindow && !pillWindow.isDestroyed() && !expanded) {
              const row = (r.data?.rows || [])[0];
              if (row) sendPill("pill:toast", row);
            }
            notifBelumTerakhir = belum;
          } catch {}
        }, 45000)
      );

      log("ISLAND_READY");
    } catch (e) {
      log("whenReady error: " + (e && e.stack ? e.stack : e));
    }
  });

  app.on("will-quit", () => {
    app.isQuitting = true;
    globalShortcut.unregisterAll();
    if (global.__lockinKursor) {
      clearInterval(global.__lockinKursor);
      global.__lockinKursor = null;
    }
    for (const iv of intervals) clearInterval(iv);
    if (timerIstirahat) {
      clearTimeout(timerIstirahat);
      timerIstirahat = null;
    }
    if (daemonProc) {
      try { daemonProc.kill(); } catch {}
      daemonProc = null;
    }
    if (islandTray) {
      try { islandTray.destroy(); } catch {}
      islandTray = null;
    }
    removeIslandPid();
  });

  app.on("window-all-closed", () => {});
}
