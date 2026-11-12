const { app, BrowserWindow, globalShortcut, screen, ipcMain, shell } = require("electron");
const path = require("path");

// ponytail: desktop ini memuat dev server Next yang sudah jalan di :3001.
// Nanti (potongan akhir) diubah jadi memuat build produksi + spawn server sendiri.
const APP_URL = process.env.LOCKIN_URL || "http://localhost:3001";

let mainWindow = null;
let pillWindow = null;
let expanded = false;

const PILL_W = 460;
const PILL_H = 92;
const PILL_H_OPEN = 420;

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

  pillWindow.on("closed", () => { console.log("DIAG pill closed"); pillWindow = null; });
  pillWindow.webContents.on("render-process-gone", (_e, d) => console.log("DIAG pill render gone", JSON.stringify(d)));
  pillWindow.on("unresponsive", () => console.log("DIAG pill unresponsive"));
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
  createPill();

  const okToggle = globalShortcut.register("Control+Space", () => {
    if (!pillWindow) return createPill();
    pillWindow.show();
    setExpanded(!expanded);
  });

  // Ctrl+Shift+L dipakai program lain di laptop ini (register gagal), coba berurutan.
  let okMain = false;
  for (const combo of ["Control+Alt+L", "Control+Alt+Space", "Control+Shift+K"]) {
    okMain = globalShortcut.register(combo, () => {
      console.log("DIAG hotkey main ditekan: " + combo);
      showMain();
    });
    if (okMain) { console.log("DIAG hotkey buka app = " + combo); break; }
  }

  console.log("LOCKIN_DESKTOP_READY pill=" + !!pillWindow + " hotkeyToggle=" + okToggle + " hotkeyMain=" + okMain);
});

ipcMain.handle("pill:toggle", (_e, next) => {
  setExpanded(typeof next === "boolean" ? next : !expanded);
  return expanded;
});

ipcMain.on("pill:open", (_e, route) => { console.log("DIAG pill minta buka " + (route || "/dashboard")); showMain(route || "/dashboard"); });
ipcMain.on("pill:quit", () => app.quit());

app.on("will-quit", () => globalShortcut.unregisterAll());
app.on("before-quit", () => console.log("DIAG before-quit"));
app.on("child-process-gone", (_e, d) => console.log("DIAG child gone", JSON.stringify(d)));
process.on("exit", (c) => console.log("DIAG exit", c));
// Pill tetap hidup walau semua jendela ditutup.
app.on("window-all-closed", () => console.log("DIAG all windows closed"));
