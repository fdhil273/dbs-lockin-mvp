const fs = require("fs");
const path = require("path");
const crypto = require("crypto");
const { execFileSync } = require("child_process");
const { buildIcon, verifyIcoFile } = require("./build-icon");

const ROOT = path.join(__dirname, "..");
const PACK_NEXT = path.join(ROOT, "pack-next");
const ELECTRON_SRC = path.join(ROOT, "electron");
const PACKAGE_JSON = path.join(ROOT, "package.json");
const ELECTRON_DIST = path.join(ROOT, "node_modules", "electron", "dist");
const DIST_EXE = path.join(ROOT, "dist-exe");
const UNPACKED_DIR = path.join(DIST_EXE, "LockIn");
const RESOURCES_APP_DIR = path.join(UNPACKED_DIR, "resources", "app");
const ICO_PATH = path.join(ROOT, "electron", "assets", "icon.ico");
const RCEDIT_PATH = path.join(ROOT, "node_modules", "electron-winstaller", "vendor", "rcedit.exe");
const NSI_PATH = path.join(ROOT, "scripts", "lockin.nsi");

function writeSha256File(filePath) {
  const hash = crypto.createHash("sha256").update(fs.readFileSync(filePath)).digest("hex");
  const outPath = `${filePath}.sha256`;
  fs.writeFileSync(outPath, `${hash}  ${path.basename(filePath)}\n`, "utf8");
  return { outPath, hash };
}

function findMakensis() {
  const explicitCandidates = [
    process.env.MAKENSIS_PATH,
    "C:\\Program Files (x86)\\NSIS\\makensis.exe",
    "C:\\Program Files\\NSIS\\makensis.exe",
  ].filter(Boolean);

  for (const candidate of explicitCandidates) {
    if (fs.existsSync(candidate)) return candidate;
  }

  const localAppData = process.env.LOCALAPPDATA || path.join(require("os").homedir(), "AppData", "Local");
  const cacheRoot = path.join(localAppData, "electron-builder", "Cache");
  if (fs.existsSync(cacheRoot)) {
    const queue = [cacheRoot];
    while (queue.length) {
      const dir = queue.shift();
      let entries = [];
      try {
        entries = fs.readdirSync(dir, { withFileTypes: true });
      } catch {
        continue;
      }
      for (const ent of entries) {
        const full = path.join(dir, ent.name);
        if (ent.isFile() && ent.name.toLowerCase() === "makensis.exe") {
          return full;
        }
        if (ent.isDirectory() && (dir === cacheRoot ? ent.name.toLowerCase().startsWith("nsis-") : true)) {
          queue.push(full);
        }
      }
    }
  }

  try {
    const whereOut = execFileSync("where.exe", ["makensis.exe"], { encoding: "utf8" }).trim();
    const first = whereOut.split(/\r?\n/).find((l) => l.trim() && fs.existsSync(l.trim()));
    if (first) return first.trim();
  } catch {}

  return null;
}

function packInstaller() {
  if (!fs.existsSync(path.join(PACK_NEXT, "server.js"))) {
    throw new Error("pack-next/server.js belum ada. Jalankan build + prepare-standalone.js terlebih dahulu.");
  }
  if (!fs.existsSync(ELECTRON_DIST)) {
    throw new Error("node_modules/electron/dist tidak ditemukan.");
  }
  if (!fs.existsSync(RCEDIT_PATH)) {
    throw new Error(`rcedit.exe tidak ditemukan di ${RCEDIT_PATH}`);
  }
  const makensis = findMakensis();
  if (!makensis) {
    throw new Error("makensis.exe tidak ditemukan di electron-builder cache maupun PATH.");
  }

  // 1. Verifikasi / bangun ulang electron/assets/icon.ico (multi-res uncompressed DIB)
  const icoCheck = verifyIcoFile(ICO_PATH);
  if (!icoCheck.ok) {
    console.log("[pack-installer] icon.ico belum valid, membangun ulang via build-icon.js...");
    buildIcon();
  } else {
    console.log("[pack-installer] icon.ico terverifikasi:", icoCheck.frames.map((f) => f.width).join(", "));
  }

  // 2. Salin node_modules/electron/dist -> dist-exe/LockIn (unpacked, tanpa app.asar)
  console.log("[pack-installer] Menyiapkan dist-exe/LockIn...");
  fs.mkdirSync(DIST_EXE, { recursive: true });
  fs.rmSync(UNPACKED_DIR, { recursive: true, force: true });
  fs.cpSync(ELECTRON_DIST, UNPACKED_DIR, { recursive: true });

  const electronExe = path.join(UNPACKED_DIR, "electron.exe");
  const lockinExe = path.join(UNPACKED_DIR, "LockIn.exe");
  if (fs.existsSync(electronExe)) {
    fs.renameSync(electronExe, lockinExe);
  }
  if (!fs.existsSync(lockinExe)) {
    throw new Error("LockIn.exe gagal disiapkan di dist-exe/LockIn");
  }

  // Hapus default_app.asar bawaan electron/dist agar Electron langsung menjalankan resources/app
  const defaultAsar = path.join(UNPACKED_DIR, "resources", "default_app.asar");
  if (fs.existsSync(defaultAsar)) {
    fs.rmSync(defaultAsar, { force: true });
  }

  // 3. Salin pack-next/*, electron/*, dan package.json ke resources/app/
  console.log("[pack-installer] Menyalin pack-next, electron, dan package.json ke resources/app/...");
  fs.mkdirSync(RESOURCES_APP_DIR, { recursive: true });
  fs.cpSync(PACK_NEXT, RESOURCES_APP_DIR, { recursive: true });
  fs.cpSync(ELECTRON_SRC, path.join(RESOURCES_APP_DIR, "electron"), { recursive: true });
  fs.copyFileSync(PACKAGE_JSON, path.join(RESOURCES_APP_DIR, "package.json"));
  fs.copyFileSync(ICO_PATH, path.join(UNPACKED_DIR, "lockin-app.ico"));

  // 4. Tanam ikon + metadata versi ke LockIn.exe dengan rcedit.exe
  const pkg = JSON.parse(fs.readFileSync(PACKAGE_JSON, "utf8"));
  const ver = String(pkg.version || "0.1.0");
  console.log("[pack-installer] Menjalankan rcedit pada LockIn.exe...");
  execFileSync(
    RCEDIT_PATH,
    [
      lockinExe,
      "--set-icon",
      ICO_PATH,
      "--set-version-string",
      "ProductName",
      "LockIn",
      "--set-version-string",
      "FileDescription",
      "LockIn — Jadwal, Tugas & Notulen AI",
      "--set-version-string",
      "CompanyName",
      "LockIn",
      "--set-file-version",
      ver,
      "--set-product-version",
      ver,
    ],
    { stdio: "inherit" }
  );

  // 5. Bangun installer NSIS dist-exe/LockIn-Setup.exe
  console.log("[pack-installer] Menjalankan makensis:", makensis);
  execFileSync(makensis, [NSI_PATH], { cwd: ROOT, stdio: "inherit" });

  const setupExe = path.join(DIST_EXE, "LockIn-Setup.exe");
  if (!fs.existsSync(setupExe)) {
    throw new Error("dist-exe/LockIn-Setup.exe tidak terbentuk setelah makensis selesai.");
  }
  const versionedSetupExe = path.join(DIST_EXE, `LockIn-Setup-v${ver}.exe`);
  fs.copyFileSync(setupExe, versionedSetupExe);
  const setupChecksum = writeSha256File(setupExe);
  const versionedChecksum = writeSha256File(versionedSetupExe);
  const sizeMb = (fs.statSync(setupExe).size / (1024 * 1024)).toFixed(2);
  console.log(`[pack-installer] SHA-256 (${path.basename(setupExe)}): ${setupChecksum.hash}`);
  console.log(`[pack-installer] SHA-256 (${path.basename(versionedSetupExe)}): ${versionedChecksum.hash}`);
  console.log(`[pack-installer] Selesai: ${setupExe} & ${versionedSetupExe} (${sizeMb} MB)`);
  return {
    lockinExe,
    setupExe,
    versionedSetupExe,
    setupChecksumPath: setupChecksum.outPath,
    versionedChecksumPath: versionedChecksum.outPath,
  };
}

module.exports = { findMakensis, packInstaller };

if (require.main === module) {
  try {
    packInstaller();
  } catch (err) {
    console.error("[pack-installer] GAGAL:", err && err.message ? err.message : err);
    process.exit(1);
  }
}
