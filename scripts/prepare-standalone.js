// Menyiapkan folder "pack-next" berisi server Next standalone siap-jalan dari .exe.
// Folder biasa (bukan .next) supaya electron-builder tidak membuang node_modules/.next.
const fs = require("fs");
const path = require("path");

const root = path.join(__dirname, "..");
const src = path.join(root, ".next", "standalone");
const out = path.join(root, "pack-next");

if (!fs.existsSync(path.join(src, "server.js"))) {
  console.error("server.js standalone tidak ada. Jalankan: npx next build --webpack");
  process.exit(1);
}

console.log("menyalin standalone ->", path.relative(root, out));
fs.rmSync(out, { recursive: true, force: true });
fs.cpSync(src, out, { recursive: true });

function copyDir(a, b) {
  if (!fs.existsSync(a)) return console.log("lewati:", path.relative(root, a));
  fs.mkdirSync(b, { recursive: true });
  fs.cpSync(a, b, { recursive: true });
  console.log("salin:", path.relative(root, a));
}

// public/uploads = data pengguna, JANGAN ikut dibungkus
copyDir(path.join(root, "public"), path.join(out, "public"));
fs.rmSync(path.join(out, "public", "uploads"), { recursive: true, force: true });
copyDir(path.join(root, ".next", "static"), path.join(out, ".next", "static"));
copyDir(path.join(root, "node_modules", ".prisma"), path.join(out, "node_modules", ".prisma"));

// .env: SESSION_SECRET TIDAK ikut dibungkus (dibuat acak di tiap instalasi oleh
// electron/main.js). Kunci AI & DB masih dibutuhkan app jalan — lihat catatan rilis.
const env = path.join(root, ".env");
if (fs.existsSync(env)) {
  const isi = fs
    .readFileSync(env, "utf8")
    .split(/\r?\n/)
    .filter((baris) => !/^SESSION_SECRET\s*=/.test(baris))
    .join("\n");
  fs.writeFileSync(path.join(out, ".env"), isi + "\nSESSION_SECRET=\"\"\n");
  console.log("salin: .env (SESSION_SECRET dikosongkan)");
} else {
  console.log("PERINGATAN: .env tidak ditemukan");
}

// Penjaga: tolong-menolong mencegah kebocoran terulang.
const bocor = [];
const outEnv = path.join(out, ".env");
if (fs.existsSync(outEnv)) {
  const m = fs.readFileSync(outEnv, "utf8").match(/^SESSION_SECRET="?([^"\n]+)"?/m);
  if (m && m[1].trim().length > 0) bocor.push(".env masih memuat SESSION_SECRET");
}
if (fs.existsSync(path.join(out, "public", "uploads"))) bocor.push("public/uploads ikut terbungkus");
if (bocor.length) {
  console.error("PEMBUNGKUSAN DIBATALKAN:\n - " + bocor.join("\n - "));
  process.exit(1);
}

const cek = ["server.js", "node_modules", ".next", ".env"].filter((f) => fs.existsSync(path.join(out, f)));
console.log("isi pack-next:", cek.join(", "));
if (cek.length < 4) {
  console.error("pack-next belum lengkap, pembungkusan dibatalkan.");
  process.exit(1);
}
console.log("pack-next siap.");
