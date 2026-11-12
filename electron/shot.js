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

// Data palsu supaya tampilan terisi, tanpa perlu server/DB.
const DEMO = {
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
ipcMain.handle("pill:toggle", (_e, v) => v);
ipcMain.handle("voice:add", () => ({ error: "mode tangkapan layar" }));
ipcMain.on("pill:hover", () => {});
ipcMain.on("pill:open", () => {});
ipcMain.on("pill:quit", () => {});

app.whenReady().then(async () => {
  const win = new BrowserWindow({
    width: 520,
    height: 556,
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
      capText: document.querySelector('.cap').innerText.replace(/\\n/g, ' | '),
      anakPanel: [...document.querySelector('.panel').children].map(e =>
        e.className + ':' + Math.round(e.getBoundingClientRect().height))
    });
  })()`);

  console.log("SHOT " + OUT + " " + JSON.stringify(img.getSize()) + " open=" + OPEN + " ukur=" + ukur);
  app.quit();
});
