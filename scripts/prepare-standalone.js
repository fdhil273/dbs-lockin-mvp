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

copyDir(path.join(root, "public"), path.join(out, "public"));
copyDir(path.join(root, ".next", "static"), path.join(out, ".next", "static"));
copyDir(path.join(root, "node_modules", ".prisma"), path.join(out, "node_modules", ".prisma"));

const env = path.join(root, ".env");
if (fs.existsSync(env)) {
  fs.copyFileSync(env, path.join(out, ".env"));
  console.log("salin: .env");
} else {
  console.log("PERINGATAN: .env tidak ditemukan");
}

const cek = ["server.js", "node_modules", ".next", ".env"].filter((f) => fs.existsSync(path.join(out, f)));
console.log("isi pack-next:", cek.join(", "));
if (cek.length < 4) {
  console.error("pack-next belum lengkap, pembungkusan dibatalkan.");
  process.exit(1);
}
console.log("pack-next siap.");
