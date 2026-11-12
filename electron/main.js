const { app, BrowserWindow, globalShortcut, screen, ipcMain, session } = require("electron");
const path = require("path");
const fs = require("fs");

// ponytail: desktop ini memuat dev server Next yang sudah jalan di :3001.
// Nanti (potongan akhir) diubah jadi memuat build produksi + spawn server sendiri.
const APP_URL = process.env.LOCKIN_URL || "http://localhost:3001";

let mainWindow = null;
let pillWindow = null;
let expanded = false;

const PILL_W = 460;
const PILL_H = 92;
const PILL_H_OPEN = 420;

// Kunci API dibaca dari .env yang sama dengan Next (tak pernah dikirim ke halaman).
function env(key) {
  try {
    const t = fs.readFileSync(path.join(__dirname, "..", ".env"), "utf8");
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
    "https://api.deepgram.com/v1/listen?model=nova-2&language=id&smart_format=true&punctuate=true",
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
    y: 8,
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

  // Jangan pernah hilang di belakang jendela lain.
  pillWindow.setAlwaysOnTop(true, "screen-saver");
  pillWindow.setVisibleOnAllWorkspaces(true, { visibleOnFullScreen: true });
  pillWindow.loadFile(path.join(__dirname, "pill.html"));

  pillWindow.on("closed", () => { pillWindow = null; });
}

function setExpanded(next) {
  expanded = next;
  if (!pillWindow) return;
  const { width } = screen.getPrimaryDisplay().workAreaSize;
  pillWindow.setBounds({
    x: Math.round((width - PILL_W) / 2),
    y: 8,
    width: PILL_W,
    height: next ? PILL_H_OPEN : PILL_H,
  });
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
  mainWindow.loadURL(APP_URL + route);
  mainWindow.on("closed", () => { mainWindow = null; });
}

app.whenReady().then(() => {
  // Pill butuh mikrofon; izin lain tetap ditolak.
  session.defaultSession.setPermissionRequestHandler((_wc, permission, cb) => {
    cb(permission === "media" || permission === "audioCapture");
  });

  createPill();

  const okToggle = globalShortcut.register("Control+Space", () => {
    if (!pillWindow) return createPill();
    pillWindow.show();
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
  setExpanded(typeof next === "boolean" ? next : !expanded);
  return expanded;
});

// Bicara -> teks -> simpan ke DB lewat API Next. Cookie sesi disuntik dari sini
// karena halaman pill berjalan di file:// dan tak punya cookie localhost.
ipcMain.handle("voice:add", async (_e, bytes) => {
  try {
    const buf = Buffer.from(bytes);
    if (buf.length < 2000) return { error: "rekaman terlalu pendek" };

    const transcript = (await transcribe(buf)).trim();
    if (!transcript) return { error: "tak ada suara terdeteksi" };

    const r = await fetch(APP_URL + "/api/quick-add", {
      method: "POST",
      headers: { "Content-Type": "application/json", Cookie: await cookieHeader() },
      body: JSON.stringify({ transcript }),
    });
    const data = await r.json();
    if (!r.ok) return { error: data?.error || "gagal simpan", transcript };
    return { transcript, message: data.message, created: data.created || [] };
  } catch (e) {
    return { error: String((e && e.message) || e) };
  }
});

ipcMain.on("pill:open", (_e, route) => showMain(route || "/dashboard"));
ipcMain.on("pill:quit", () => app.quit());

app.on("will-quit", () => globalShortcut.unregisterAll());
// Pill tetap hidup walau jendela app ditutup.
app.on("window-all-closed", () => {});
