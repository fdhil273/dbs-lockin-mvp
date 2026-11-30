const { app, BrowserWindow, globalShortcut, ipcMain, session, desktopCapturer, Tray, Menu, nativeImage, safeStorage, shell, dialog } = require("electron");
const path = require("path");
const fs = require("fs");
const os = require("os");
const crypto = require("crypto");
const { spawn } = require("child_process");
const { createRuntimeSecrets } = require("./runtime-secrets");
const { createLocalStore } = require("./local-store");

const SHARED_DIR = process.env.LOCKIN_SHARED_DIR || app.getPath("userData");

if (process.argv.includes("--island-only")) {
  global.__LOCKIN_SHARED_DIR = SHARED_DIR;
  module.exports = require("./island-main");
} else {
  startMainApp();
}

function startMainApp() {
  app.isQuitting = false;
  if (process.platform === "win32") {
    try { app.setAppUserModelId("id.lockin.waicy"); } catch {}
  }

  const LOG = path.join(os.tmpdir(), "lockin-main.log");
  const SERVER_LOG = path.join(os.tmpdir(), "lockin-server.log");
  const SHARED_PREFS_PATH = path.join(SHARED_DIR, "shared-prefs.json");
  const ISLAND_AUTH_PATH = path.join(SHARED_DIR, "island-auth.json");
  const ISLAND_PID_PATH = path.join(SHARED_DIR, "island-pid.json");
  const MAIN_PID_PATH = path.join(SHARED_DIR, "main-pid.json");
  const PILL_PREFS_PATH = path.join(SHARED_DIR, "pill-prefs.json");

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

  log("=== main mulai (packaged=" + app.isPackaged + ", pid=" + process.pid + ") ===");

  const IS_PROD = app.isPackaged;
  // Build juri = klien tipis: aplikasi membuka server publik, bukan menjalankan
  // server+DB sendiri (itu yang memaksa user mengisi DATABASE_URL).
  // Mode lokal tetap tersedia lewat LOCKIN_LOCAL_SERVER=1 untuk dev/demo offline.
  const HOSTED_URL = "https://lockin.web.id";
  const PAKAI_SERVER_LOKAL =
    !IS_PROD || process.env.LOCKIN_LOCAL_SERVER === "1" || !!process.env.LOCKIN_LOCAL_SERVER;
  const APP_URL =
    process.env.LOCKIN_URL ||
    (PAKAI_SERVER_LOKAL ? (IS_PROD ? "http://127.0.0.1:3001" : "http://localhost:3001") : HOSTED_URL);

  function isSameAppOrigin(targetUrl) {
    try {
      return new URL(targetUrl).origin === new URL(APP_URL).origin;
    } catch {
      return false;
    }
  }

  const gotSingleLock = app.requestSingleInstanceLock();
  if (!gotSingleLock) {
    log("APP sudah jalan — instance kedua ditutup");
    app.quit();
    return;
  }

  let mainWindow = null;
  let mainTray = null;
  let serverProc = null;
  let serverRetries = 0;
  let serverResetTimer = null;
  let serverStartingPromise = null;
  let serverReady = !IS_PROD || !PAKAI_SERVER_LOKAL;
  let pendingSecondRoute = null;
  let pickedMeetingSourceId = null;
  let pickedMeetingSourceAt = 0;
  let lastAuthHeaderWritten = null;
  let islandSpawningUntil = 0;
  let lastSharedPrefsStr = "";

  const runtimeSecrets = createRuntimeSecrets({
    sharedDir: SHARED_DIR,
    isPackaged: IS_PROD,
    safeStorage,
  });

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

  const localStore = createLocalStore({
    sharedDir: SHARED_DIR,
    protect: protectSecret,
    unprotect: unprotectSecret,
  });

  function writeJsonAtomic(filePath, data, mode) {
    try {
      fs.mkdirSync(path.dirname(filePath), { recursive: true });
      const tmp = filePath + ".tmp." + process.pid;
      const opts = mode ? { mode } : undefined;
      fs.writeFileSync(tmp, JSON.stringify(data, null, 2), opts);
      try {
        fs.renameSync(tmp, filePath);
      } catch {
        fs.writeFileSync(filePath, JSON.stringify(data, null, 2), opts);
        try { fs.unlinkSync(tmp); } catch {}
      }
      if (mode) {
        try { fs.chmodSync(filePath, mode); } catch {}
      }
    } catch (e) {
      log("writeJsonAtomic gagal (" + path.basename(filePath) + "): " + e.message);
    }
  }

  function writeMainPid() {
    writeJsonAtomic(MAIN_PID_PATH, { pid: process.pid, startedAt: Date.now() });
  }

  function removeMainPid() {
    try {
      if (!fs.existsSync(MAIN_PID_PATH)) return;
      const j = JSON.parse(fs.readFileSync(MAIN_PID_PATH, "utf8"));
      if (j && j.pid === process.pid) fs.unlinkSync(MAIN_PID_PATH);
    } catch {}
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
        const parsed = JSON.parse(fs.readFileSync(SHARED_PREFS_PATH, "utf8"));
        return normalizeSharedPrefs(parsed);
      }
    } catch {}
    return { lang: "en", theme: "system", pillAktif: true };
  }

  function syncPillPrefsEnabled(enabled) {
    try {
      let cur = {};
      if (fs.existsSync(PILL_PREFS_PATH)) {
        const parsed = JSON.parse(fs.readFileSync(PILL_PREFS_PATH, "utf8"));
        if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) cur = parsed;
      }
      writeJsonAtomic(PILL_PREFS_PATH, { ...cur, pillAktif: !!enabled });
    } catch {}
  }

  function writeSharedPrefs(patch, opts = {}) {
    const notifyWindow = opts.notifyWindow !== false;
    const current = readSharedPrefs();
    const next = normalizeSharedPrefs({ ...current, ...(patch || {}) });
    const serialized = JSON.stringify(next);
    lastSharedPrefsStr = serialized;
    writeJsonAtomic(SHARED_PREFS_PATH, next);
    if (patch && typeof patch.pillAktif === "boolean") {
      syncPillPrefsEnabled(patch.pillAktif);
    }
    if (
      notifyWindow &&
      mainWindow &&
      !mainWindow.isDestroyed() &&
      mainWindow.webContents &&
      !mainWindow.webContents.isDestroyed()
    ) {
      try { mainWindow.webContents.send("shared:prefs", next); } catch {}
    }
    refreshMainTrayMenu();
    return next;
  }

  let sharedPrefsDebounce = null;
  function checkSharedPrefsChange() {
    try {
      const next = readSharedPrefs();
      const serialized = JSON.stringify(next);
      if (serialized === lastSharedPrefsStr) return;
      lastSharedPrefsStr = serialized;
      if (mainWindow && !mainWindow.isDestroyed() && mainWindow.webContents && !mainWindow.webContents.isDestroyed()) {
        try { mainWindow.webContents.send("shared:prefs", next); } catch {}
      }
      refreshMainTrayMenu();
    } catch {}
  }

  function startWatchingSharedPrefs() {
    try {
      fs.mkdirSync(SHARED_DIR, { recursive: true });
      if (!fs.existsSync(SHARED_PREFS_PATH)) {
        writeJsonAtomic(SHARED_PREFS_PATH, readSharedPrefs());
      }
      lastSharedPrefsStr = JSON.stringify(readSharedPrefs());
      fs.watch(SHARED_DIR, (_eventType, filename) => {
        if (filename && filename !== "shared-prefs.json") return;
        clearTimeout(sharedPrefsDebounce);
        sharedPrefsDebounce = setTimeout(checkSharedPrefsChange, 30);
      });
    } catch {}
    setInterval(checkSharedPrefsChange, 2000);
  }

  function sessionSecret() {
    try {
      const f = path.join(SHARED_DIR, "session.secret");
      if (fs.existsSync(f)) {
        const isi = fs.readFileSync(f, "utf8").trim();
        if (isi.length >= 32) return isi;
      }
      const baru = crypto.randomBytes(32).toString("hex");
      fs.mkdirSync(path.dirname(f), { recursive: true });
      fs.writeFileSync(f, baru, { mode: 0o600 });
      return baru;
    } catch {
      return "";
    }
  }

  async function startServer() {
    if (!PAKAI_SERVER_LOKAL) return;
    if (!IS_PROD) return;
    if (serverStartingPromise) return serverStartingPromise;
    serverStartingPromise = (async () => {
      try {
        const dir = path.join(process.resourcesPath, "app");
        const uploadsDir = path.join(SHARED_DIR, "uploads");
        const cacheDir = path.join(SHARED_DIR, "data-cache");
        try { fs.mkdirSync(uploadsDir, { recursive: true }); } catch {}
        try { fs.mkdirSync(cacheDir, { recursive: true }); } catch {}

        let logFd = "ignore";
        try {
          logFd = fs.openSync(SERVER_LOG, "a");
        } catch {}

        const runtimeEnv = runtimeSecrets.getServerEnvOverrides();
        const dbUrl = String(runtimeEnv.DATABASE_URL || process.env.DATABASE_URL || "").trim();
        if (!dbUrl && PAKAI_SERVER_LOKAL) {
          // Instalasi baru tidak membawa kredensial DB (sengaja, lihat
          // prepare-standalone.js). Tanpa ini halaman cuma menampilkan
          // "server error" tanpa petunjuk.
          log("DATABASE_URL kosong: berkas runtime .env belum ada");
          try {
            dialog.showErrorBox(
              "Database belum dikonfigurasi",
              [
                "LockIn butuh koneksi database untuk berjalan.",
                "",
                "Buat berkas ini di komputer ini:",
                path.join(SHARED_DIR, ".env"),
                "",
                "Isi minimal:",
                'DATABASE_URL="postgresql://..."',
                'DIRECT_URL="postgresql://..."',
                "",
                "Cara cepat: salin berkas .env dari komputer yang LockIn-nya sudah jalan",
                "(%APPDATA%\\lockin-mvp\\.env), lalu buka ulang aplikasi.",
              ].join("\n")
            );
          } catch {}
        }

        serverProc = spawn(process.execPath, [path.join(dir, "server.js")], {
          cwd: dir,
          env: {
            ...process.env,
            ...runtimeEnv,
            PORT: "3001",
            HOSTNAME: "127.0.0.1",
            NODE_OPTIONS: "--dns-result-order=ipv4first",
            ELECTRON_RUN_AS_NODE: "1",
            SESSION_SECRET: sessionSecret(),
            LOCAL_CACHE_DIR: cacheDir,
            LOCAL_UPLOADS_DIR: uploadsDir,
          },
          stdio: ["ignore", logFd, logFd],
          windowsHide: true,
        });

        if (typeof logFd === "number") {
          try { fs.closeSync(logFd); } catch {}
        }

        const procRef = serverProc;
        procRef.on("error", (err) => {
          log("SERVER spawn error: " + err.message);
        });
        procRef.on("exit", (code, signal) => {
          log("SERVER exit code=" + code + " signal=" + signal + " quitting=" + !!app.isQuitting);
          if (serverResetTimer) { clearTimeout(serverResetTimer); serverResetTimer = null; }
          if (serverProc === procRef) serverProc = null;
          if (app.isQuitting || procRef.__manualRestart) return;
          if (serverRetries < 10) {
            serverRetries++;
            const delay = Math.min(30000, 1000 * Math.pow(2, serverRetries - 1));
            log("SERVER auto-restart #" + serverRetries + " dalam " + delay + "ms");
            setTimeout(() => {
              if (!app.isQuitting && !serverProc) {
                startServer().catch((e) => log("SERVER restart error: " + e.message));
              }
            }, delay);
          } else {
            log("SERVER mencapai batas 10 percobaan restart");
          }
        });

        for (let i = 0; i < 120; i++) {
          if (app.isQuitting || serverProc !== procRef) return;
          try {
            const r = await fetch(APP_URL + "/login", { signal: AbortSignal.timeout(1500) });
            if (r.ok) {
              log("SERVER siap");
              if (serverResetTimer) clearTimeout(serverResetTimer);
              serverResetTimer = setTimeout(() => { serverRetries = 0; }, 30000);
              return;
            }
          } catch {}
          await new Promise((r) => setTimeout(r, 500));
        }
        log("SERVER tidak menjawab dalam batas waktu");
      } finally {
        serverStartingPromise = null;
      }
    })();
    return serverStartingPromise;
  }

  async function restartServer() {
    if (!PAKAI_SERVER_LOKAL || !IS_PROD) return;
    if (serverStartingPromise) {
      try { await serverStartingPromise; } catch {}
    }
    if (serverProc) {
      const oldProc = serverProc;
      oldProc.__manualRestart = true;
      await new Promise((resolve) => {
        let done = false;
        const finish = () => {
          if (done) return;
          done = true;
          resolve();
        };
        oldProc.once("exit", finish);
        try { oldProc.kill(); } catch { finish(); }
        setTimeout(() => {
          try { if (serverProc === oldProc) oldProc.kill("SIGKILL"); } catch {}
          finish();
        }, 3000);
      });
      if (serverProc === oldProc) serverProc = null;
    }
    serverRetries = 0;
    serverReady = false;
    await startServer();
    serverReady = true;
  }

  function isIslandRunning() {
    try {
      if (!fs.existsSync(ISLAND_PID_PATH)) return false;
      const data = JSON.parse(fs.readFileSync(ISLAND_PID_PATH, "utf8"));
      const pid = Number(data && data.pid);
      if (!Number.isInteger(pid) || pid <= 0 || pid === process.pid) return false;
      process.kill(pid, 0);
      return true;
    } catch (e) {
      if (e && e.code === "EPERM") return true;
      return false;
    }
  }

  function spawnIslandChild() {
    if (isIslandRunning()) return false;
    if (Date.now() < islandSpawningUntil) return false;
    islandSpawningUntil = Date.now() + 2500;
    const baseArgs = app.isPackaged ? [] : [path.join(__dirname, "..")];
    const child = spawn(process.execPath, [...baseArgs, "--island-only"], {
      detached: true,
      stdio: "ignore",
      env: { ...process.env, LOCKIN_SHARED_DIR: SHARED_DIR },
    });
    child.unref();
    log("ISLAND spawned detached pid=" + (child.pid || "?"));
    return true;
  }

  async function launchIslandAndWait() {
    if (isIslandRunning()) return { ok: true, launched: false, running: true };
    const spawned = spawnIslandChild();
    if (!spawned && isIslandRunning()) return { ok: true, launched: false, running: true };
    for (let i = 0; i < 12; i++) {
      await new Promise((r) => setTimeout(r, 150));
      if (isIslandRunning()) return { ok: true, launched: spawned, running: true };
    }
    return { ok: true, launched: spawned, running: isIslandRunning() };
  }

  let authSyncTimer = null;
  async function syncIslandAuth(force = false) {
    try {
      const list = await session.defaultSession.cookies.get({ url: APP_URL });
      const header = list.map((c) => `${c.name}=${c.value}`).join("; ");
      if (!header) {
        lastAuthHeaderWritten = "";
        try {
          if (fs.existsSync(ISLAND_AUTH_PATH)) fs.unlinkSync(ISLAND_AUTH_PATH);
        } catch {}
        return;
      }
      if (!force && header === lastAuthHeaderWritten && fs.existsSync(ISLAND_AUTH_PATH)) return;
      lastAuthHeaderWritten = header;
      const payload = {
        updatedAt: Date.now(),
        url: APP_URL,
        cookies: list.map((c) => ({ name: c.name, value: c.value })),
        header,
      };
      // Ditulis polos (mode 0600) karena proses island memakai userData sendiri
      // sehingga kunci DPAPI-nya beda dan tidak bisa mendekripsi berkas ini.
      writeJsonAtomic(ISLAND_AUTH_PATH, payload, 0o600);
    } catch (e) {
      log("syncIslandAuth gagal: " + e.message);
    }
  }

  function sanitizeRoute(route) {
    if (typeof route !== "string") return "/dashboard";
    const trimmed = route.trim();
    if (!trimmed.startsWith("/") || trimmed.startsWith("//") || trimmed.includes("..")) return "/dashboard";
    return /^\/[a-z0-9\/_-]*(?:\?[a-z0-9_=&%.-]*)?$/i.test(trimmed) ? trimmed : "/dashboard";
  }

  const GOOGLE_EXTERNAL_HOSTS = new Set([
    "accounts.google.com",
    "drive.google.com",
    "docs.google.com",
    "sheets.google.com",
    "slides.google.com",
  ]);

  function pasangPenjaga(win) {
    try {
      win.webContents.setWindowOpenHandler(({ url }) => {
        try {
          const parsed = new URL(url);
          if (parsed.protocol === "https:" && GOOGLE_EXTERNAL_HOSTS.has(parsed.hostname.toLowerCase())) {
            shell.openExternal(parsed.toString()).catch(() => {});
          }
        } catch {}
        return { action: "deny" };
      });
      win.webContents.on("will-navigate", (e, url) => {
        if (!isSameAppOrigin(url)) e.preventDefault();
      });
    } catch {}
  }

  function showMain(route = "/dashboard", navigateIfOpen = false) {
    const aman = sanitizeRoute(route);
    if (mainWindow && !mainWindow.isDestroyed()) {
      try {
        if (mainWindow.isMinimized()) mainWindow.restore();
        mainWindow.show();
        mainWindow.focus();
        if (navigateIfOpen) {
          mainWindow.loadURL(APP_URL + aman).catch((e) => log("loadURL gagal: " + e.message));
        }
      } catch {}
      return;
    }

    const iconPath = path.join(__dirname, "assets", "icon.png");
    const icoPath = path.join(__dirname, "assets", "icon.ico");
    const winIcon = process.platform === "win32" && fs.existsSync(icoPath) ? icoPath : iconPath;
    const winOpts = {
      width: 1280,
      height: 860,
      minWidth: 900,
      minHeight: 600,
      backgroundColor: "#0b0b0f",
      autoHideMenuBar: true,
      webPreferences: {
        preload: path.join(__dirname, "preload-main.js"),
        contextIsolation: true,
        nodeIntegration: false,
        sandbox: true,
      },
    };
    if (fs.existsSync(winIcon)) winOpts.icon = winIcon;

    mainWindow = new BrowserWindow(winOpts);
    pasangPenjaga(mainWindow);

    let loadRetries = 0;
    let renderReloadCount = 0;
    let renderReloadWindowReset = null;

    mainWindow.loadURL(APP_URL + aman).catch((e) => log("loadURL gagal: " + e.message));
    mainWindow.webContents.on("did-fail-load", (_e, code, desc, _url, isMainFrame) => {
      log("did-fail-load " + code + " " + desc);
      if (isMainFrame && code !== -3 && !app.isQuitting && loadRetries < 5) {
        loadRetries++;
        setTimeout(() => {
          if (mainWindow && !mainWindow.isDestroyed() && !app.isQuitting) {
            mainWindow.loadURL(APP_URL + aman).catch(() => {});
          }
        }, 1500);
      }
    });
    mainWindow.webContents.on("did-finish-load", () => {
      loadRetries = 0;
      log("main selesai memuat");
      syncIslandAuth().catch(() => {});
    });
    mainWindow.webContents.on("did-navigate", () => {
      syncIslandAuth().catch(() => {});
    });
    mainWindow.webContents.on("did-navigate-in-page", () => {
      syncIslandAuth().catch(() => {});
    });
    mainWindow.webContents.on("render-process-gone", (_e, d) => {
      log("MAIN renderer gone: " + JSON.stringify(d));
      if (app.isQuitting || !mainWindow || mainWindow.isDestroyed()) return;
      if (renderReloadCount >= 5) {
        log("MAIN renderer reload cap tercapai");
        return;
      }
      renderReloadCount++;
      clearTimeout(renderReloadWindowReset);
      renderReloadWindowReset = setTimeout(() => { renderReloadCount = 0; }, 30000);
      setTimeout(() => {
        if (mainWindow && !mainWindow.isDestroyed() && !app.isQuitting) {
          try { mainWindow.reload(); } catch {}
        }
      }, 800);
    });
    mainWindow.on("closed", () => {
      log("main ditutup");
      mainWindow = null;
    });
    log("main window dibuat " + mainWindow.getBounds().width + "x" + mainWindow.getBounds().height);
  }

  function refreshMainTrayMenu() {
    if (!mainTray) return;
    try {
      const { lang } = readSharedPrefs();
      const isEn = lang === "en";
      const menu = Menu.buildFromTemplate([
        { label: isEn ? "Open Dashboard" : "Buka Dashboard", click: () => showMain("/dashboard", false) },
        { label: isEn ? "Open Dynamic Island" : "Buka Dynamic Island", click: () => { launchIslandAndWait().catch(() => {}); } },
        { type: "separator" },
        {
          label: isEn ? "Quit Main App" : "Keluar App Utama",
          click: () => {
            app.isQuitting = true;
            app.quit();
          },
        },
      ]);
      mainTray.setContextMenu(menu);
      mainTray.setToolTip("LockIn");
    } catch (e) {
      log("refreshMainTrayMenu gagal: " + e.message);
    }
  }

  function createMainTray() {
    try {
      const iconPath = path.join(__dirname, "assets", "icon.png");
      if (!fs.existsSync(iconPath)) return;
      const img = nativeImage.createFromPath(iconPath);
      if (img.isEmpty()) return;
      mainTray = new Tray(img.resize({ width: 16, height: 16 }));
      mainTray.on("click", () => showMain("/dashboard", false));
      mainTray.on("double-click", () => showMain("/dashboard", false));
      refreshMainTrayMenu();
    } catch (e) {
      log("createMainTray gagal: " + e.message);
    }
  }

  async function shouldAutoLaunchIsland() {
    if (process.argv.includes("--no-island")) return false;
    try {
      if (fs.existsSync(SHARED_PREFS_PATH) && readSharedPrefs().pillAktif === false) return false;
    } catch {}
    try {
      if (fs.existsSync(PILL_PREFS_PATH)) {
        const p = JSON.parse(fs.readFileSync(PILL_PREFS_PATH, "utf8"));
        if (p && p.pillAktif === false) return false;
      }
    } catch {}
    try {
      const list = await session.defaultSession.cookies.get({ url: APP_URL });
      const ck = list.map((c) => `${c.name}=${c.value}`).join("; ");
      if (ck) {
        const r = await fetch(APP_URL + "/api/prefs", {
          headers: { Cookie: ck },
          signal: AbortSignal.timeout(2500),
          cache: "no-store",
        });
        if (r.ok) {
          const data = await r.json().catch(() => ({}));
          if (typeof data.pillAktif === "boolean" && data.pillAktif === false) return false;
        }
      }
    } catch {}
    return true;
  }

  app.on("second-instance", (_event, argv) => {
    const routeArg = (argv || []).find((a) => typeof a === "string" && a.startsWith("--open-route="));
    const route = routeArg ? sanitizeRoute(routeArg.slice("--open-route=".length)) : "/dashboard";
    if (!serverReady) {
      pendingSecondRoute = route;
      return;
    }
    showMain(route, !!routeArg);
  });

  // ---- IPC handlers untuk mainWindow ----
  ipcMain.handle("meeting:sources", async (e) => {
    if (!isSameAppOrigin(e?.senderFrame?.url)) {
      return { ok: false, error: "forbidden_origin" };
    }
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
    } catch (err) {
      log("meeting:sources gagal: " + err.message);
      return [];
    }
  });

  ipcMain.handle("meeting:pick", (e, sourceId) => {
    if (!isSameAppOrigin(e?.senderFrame?.url)) {
      return { ok: false, error: "forbidden_origin" };
    }
    const id = typeof sourceId === "string" && sourceId.trim() ? sourceId.trim() : null;
    pickedMeetingSourceId = id;
    pickedMeetingSourceAt = id ? Date.now() : 0;
    return { ok: !!id };
  });

  ipcMain.handle("app:launch-island", (e) => {
    if (!isSameAppOrigin(e?.senderFrame?.url)) {
      return { ok: false, error: "forbidden_origin" };
    }
    return launchIslandAndWait();
  });

  ipcMain.handle("app:island-status", (e) => {
    if (!isSameAppOrigin(e?.senderFrame?.url)) {
      return { ok: false, error: "forbidden_origin" };
    }
    return { running: isIslandRunning() };
  });

  ipcMain.handle("shared:get", (e) => {
    if (!isSameAppOrigin(e?.senderFrame?.url)) {
      return { ok: false, error: "forbidden_origin" };
    }
    return readSharedPrefs();
  });

  ipcMain.handle("shared:set", (e, patch) => {
    if (!isSameAppOrigin(e?.senderFrame?.url)) {
      return { ok: false, error: "forbidden_origin" };
    }
    return writeSharedPrefs(patch, { notifyWindow: false });
  });

  ipcMain.handle("app:set-island-enabled", async (e, enabled) => {
    if (!isSameAppOrigin(e?.senderFrame?.url)) {
      return { ok: false, error: "forbidden_origin" };
    }
    const mau = !!enabled;
    writeSharedPrefs({ pillAktif: mau }, { notifyWindow: true });
    syncPillPrefsEnabled(mau);
    if (mau && !isIslandRunning()) {
      const launched = await launchIslandAndWait();
      return { ok: true, running: !!launched.running };
    }
    return { ok: true, running: isIslandRunning() };
  });

  ipcMain.handle("app:clear-local-data", async (e) => {
    if (!isSameAppOrigin(e?.senderFrame?.url)) {
      return { ok: false, error: "forbidden_origin" };
    }
    try {
      localStore.clearAllData();
      const cacheDir = path.join(SHARED_DIR, "data-cache");
      if (fs.existsSync(cacheDir)) {
        fs.rmSync(cacheDir, { recursive: true, force: true });
        fs.mkdirSync(cacheDir, { recursive: true });
      }
      return { ok: true };
    } catch (err) {
      log("app:clear-local-data gagal: " + err.message);
      return { ok: false };
    }
  });

  ipcMain.handle("app:save-runtime-keys", async (e, keys) => {
    if (!isSameAppOrigin(e?.senderFrame?.url)) {
      return { ok: false, error: "forbidden_origin" };
    }
    try {
      const status = runtimeSecrets.saveRuntimeKeys(keys || {});
      if (IS_PROD) {
        await restartServer();
      }
      return status;
    } catch (err) {
      log("app:save-runtime-keys gagal: " + err.message);
      return { ok: false, ...runtimeSecrets.getRuntimeKeysStatus() };
    }
  });

  ipcMain.handle("app:runtime-keys-status", (e) => {
    if (!isSameAppOrigin(e?.senderFrame?.url)) {
      return { ok: false, error: "forbidden_origin" };
    }
    return runtimeSecrets.getRuntimeKeysStatus();
  });

  app.whenReady().then(async () => {
    try {
      writeMainPid();
      startWatchingSharedPrefs();
      createMainTray();

      await startServer();
      serverReady = true;

      try {
        await session.defaultSession.clearCache();
        await session.defaultSession.clearStorageData({ storages: ["cachestorage", "serviceworkers"] });
        log("CACHE dibersihkan");
      } catch (e) {
        log("CACHE gagal dibersihkan: " + e.message);
      }

      session.defaultSession.on("will-download", (event, item) => {
        try {
          const dlUrl = (item && item.getURL && item.getURL()) || "";
          const isSameBlob =
            dlUrl.startsWith("blob:") && (isSameAppOrigin(dlUrl) || isSameAppOrigin(dlUrl.slice(5)));
          if (!isSameAppOrigin(dlUrl) && !isSameBlob) {
            event.preventDefault();
            log("DOWNLOAD ditolak url=" + dlUrl.slice(0, 120));
            return;
          }
          item.once("done", (_e, state) => {
            log("DOWNLOAD selesai state=" + state);
          });
        } catch {}
      });

      const ALLOWED_ORIGINS = new Set(["http://localhost:3001", "http://127.0.0.1:3001"]);
      try { ALLOWED_ORIGINS.add(new URL(APP_URL).origin); } catch {}
      session.defaultSession.setPermissionRequestHandler((wc, permission, cb) => {
        const url = (wc && wc.getURL && wc.getURL()) || "";
        let reqOrigin = "";
        try { reqOrigin = new URL(url).origin; } catch {}
        if (!ALLOWED_ORIGINS.has(reqOrigin)) return cb(false);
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

      session.defaultSession.cookies.on("changed", () => {
        clearTimeout(authSyncTimer);
        authSyncTimer = setTimeout(() => { syncIslandAuth().catch(() => {}); }, 250);
      });
      await syncIslandAuth(true);
      setInterval(() => { syncIslandAuth().catch(() => {}); }, 15000);

      const routeArg = process.argv.find((a) => typeof a === "string" && a.startsWith("--open-route="));
      const initialRoute = routeArg ? sanitizeRoute(routeArg.slice("--open-route=".length)) : "/dashboard";
      const targetRoute = pendingSecondRoute || initialRoute;
      pendingSecondRoute = null;

      setTimeout(() => {
        showMain(targetRoute, true);
      }, 400);

      setTimeout(async () => {
        try {
          if (await shouldAutoLaunchIsland()) {
            spawnIslandChild();
          }
        } catch (e) {
          log("auto-launch island error: " + e.message);
        }
      }, 1500);

      let okMain = false;
      for (const combo of ["Control+Alt+L", "Control+Alt+Space", "Control+Shift+K"]) {
        try {
          okMain = globalShortcut.register(combo, () => showMain("/dashboard", false));
          if (okMain) {
            log("LOCKIN_HOTKEY_APP=" + combo);
            break;
          }
        } catch {}
      }
    } catch (e) {
      log("whenReady error: " + (e && e.stack ? e.stack : e));
    }
  });

  app.on("will-quit", () => {
    app.isQuitting = true;
    globalShortcut.unregisterAll();
    if (serverResetTimer) { clearTimeout(serverResetTimer); serverResetTimer = null; }
    if (serverProc) {
      try { serverProc.kill(); } catch {}
      serverProc = null;
    }
    if (mainTray) {
      try { mainTray.destroy(); } catch {}
      mainTray = null;
    }
    removeMainPid();
  });

  // Main app tetap hidup di System Tray walau jendela ditutup.
  app.on("window-all-closed", () => {});
}
