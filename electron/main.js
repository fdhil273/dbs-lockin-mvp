const { app, BrowserWindow, globalShortcut, ipcMain, session, desktopCapturer, Tray, Menu, nativeImage } = require("electron");
const path = require("path");
const fs = require("fs");
const os = require("os");
const crypto = require("crypto");
const { spawn } = require("child_process");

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
  const APP_URL = process.env.LOCKIN_URL || (IS_PROD ? "http://127.0.0.1:3001" : "http://localhost:3001");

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
  let serverReady = !IS_PROD;
  let pendingSecondRoute = null;
  let pickedMeetingSourceId = null;
  let pickedMeetingSourceAt = 0;
  let lastAuthHeaderWritten = null;
  let islandSpawningUntil = 0;
  let lastSharedPrefsStr = "";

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
      lang: raw && raw.lang === "en" ? "en" : "id",
      theme: raw && ["system", "light", "dark"].includes(raw.theme) ? raw.theme : "system",
    };
  }

  function readSharedPrefs() {
    try {
      if (fs.existsSync(SHARED_PREFS_PATH)) {
        const parsed = JSON.parse(fs.readFileSync(SHARED_PREFS_PATH, "utf8"));
        return normalizeSharedPrefs(parsed);
      }
    } catch {}
    return { lang: "id", theme: "system" };
  }

  function writeSharedPrefs(patch, opts = {}) {
    const notifyWindow = opts.notifyWindow !== false;
    const current = readSharedPrefs();
    const next = normalizeSharedPrefs({ ...current, ...(patch || {}) });
    const serialized = JSON.stringify(next);
    lastSharedPrefsStr = serialized;
    writeJsonAtomic(SHARED_PREFS_PATH, next);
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
        sharedPrefsDebounce = setTimeout(checkSharedPrefsChange, 120);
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

        serverProc = spawn(process.execPath, [path.join(dir, "server.js")], {
          cwd: dir,
          env: {
            ...process.env,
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
          if (app.isQuitting) return;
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
      if (!force && header === lastAuthHeaderWritten && fs.existsSync(ISLAND_AUTH_PATH)) return;
      lastAuthHeaderWritten = header;
      writeJsonAtomic(
        ISLAND_AUTH_PATH,
        {
          updatedAt: Date.now(),
          url: APP_URL,
          cookies: list.map((c) => ({ name: c.name, value: c.value })),
          header,
        },
        0o600
      );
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

  function pasangPenjaga(win) {
    try {
      win.webContents.setWindowOpenHandler(() => ({ action: "deny" }));
      win.webContents.on("will-navigate", (e, url) => {
        const boleh = url.startsWith(APP_URL) || url.startsWith("file://");
        if (!boleh) e.preventDefault();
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

  ipcMain.handle("meeting:pick", (_e, sourceId) => {
    const id = typeof sourceId === "string" && sourceId.trim() ? sourceId.trim() : null;
    pickedMeetingSourceId = id;
    pickedMeetingSourceAt = id ? Date.now() : 0;
    return { ok: !!id };
  });

  ipcMain.handle("app:launch-island", () => launchIslandAndWait());
  ipcMain.handle("app:island-status", () => ({ running: isIslandRunning() }));
  ipcMain.handle("shared:get", () => readSharedPrefs());
  ipcMain.handle("shared:set", (_e, patch) => writeSharedPrefs(patch, { notifyWindow: false }));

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

      const ORIGIN_KITA = Array.from(new Set(["http://localhost:3001", "http://127.0.0.1:3001", "file://", APP_URL]));
      session.defaultSession.setPermissionRequestHandler((wc, permission, cb) => {
        const url = (wc && wc.getURL && wc.getURL()) || "";
        let origin = "";
        try { origin = new URL(url).origin; } catch {}
        const dariKita = ORIGIN_KITA.some((o) => url.startsWith(o)) || origin === "null";
        if (!dariKita) return cb(false);
        cb(permission === "media" || permission === "audioCapture" || permission === "display-capture");
      });

      session.defaultSession.setDisplayMediaRequestHandler(
        async (_req, cb) => {
          try {
            const sources = await desktopCapturer.getSources({ types: ["window", "screen"] });
            const fresh = pickedMeetingSourceId && (Date.now() - pickedMeetingSourceAt < 30000);
            const chosen =
              (fresh && sources.find((s) => s.id === pickedMeetingSourceId)) ||
              sources.find((s) => s.id.startsWith("screen:")) ||
              sources[0];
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
