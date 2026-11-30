// Menyiapkan folder "pack-next" berisi server Next standalone siap-jalan dari .exe.
// Folder biasa (bukan .next) supaya electron-builder tidak membuang node_modules/.next.
const fs = require("fs");
const path = require("path");
const { checkRepoSecrets } = require("./check-repo-secrets");

const root = path.join(__dirname, "..");
const src = path.join(root, ".next", "standalone");
const out = path.join(root, "pack-next");

try {
  checkRepoSecrets({ root });
} catch (err) {
  console.error("PEMBUNGKUSAN DIBATALKAN:", err && err.message ? err.message : err);
  process.exit(1);
}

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

// .env: default = placeholder kosong (installer publik tidak boleh bawa rahasia).
// LOCKIN_BAKE_ENV=1 memaksa kredensial ikut, khusus build yang dikirim ke penguji
// yang tidak boleh mengisi .env sendiri. PERINGATAN: siapa pun yang memegang
// installer hasil mode ini dapat membaca dan memakai kredensial tersebut.
const outEnv = path.join(out, ".env");
const BAKE_ENV = String(process.env.LOCKIN_BAKE_ENV || "") === "1";
if (BAKE_ENV) {
  const src = path.join(root, ".env");
  if (!fs.existsSync(src)) {
    console.error("LOCKIN_BAKE_ENV=1 tetapi .env repo tidak ditemukan.");
    process.exit(1);
  }
  const isi = fs
    .readFileSync(src, "utf8")
    .split(/\r?\n/)
    .filter((b) => b.trim() && !/^SESSION_SECRET\s*=/.test(b))
    .join("\n");
  fs.writeFileSync(outEnv, isi + '\nSESSION_SECRET=""\nGEMINI_MODEL="gemini-3.5-flash-lite"\n', "utf8");
  fs.writeFileSync(
    path.join(out, "PERINGATAN-KREDENSIAL.txt"),
    [
      "Installer ini memuat kredensial database dan API key secara terbuka.",
      "Siapa pun yang memiliki berkas .exe ini dapat membacanya (buka dengan 7-Zip),",
      "lalu memakai, menghapus, atau menagih atas nama pemilik kunci.",
      "",
      "Dibuat: " + new Date().toISOString(),
      "Rotasi seluruh kunci setelah masa penjurian selesai.",
    ].join("\n"),
    "utf8"
  );
  console.log("BAKE_ENV: kredensial .env ikut ke paket (mode penguji)");
} else {
  fs.writeFileSync(outEnv, 'SESSION_SECRET=""\nGEMINI_MODEL="gemini-3.5-flash-lite"\n', "utf8");
  console.log("tulis: .env placeholder aman (tanpa rahasia)");
}

// Penjaga: pastikan tidak ada rahasia atau upload user yang ikut terbawa.
const bocor = [];
if (fs.existsSync(outEnv)) {
  const envText = fs.readFileSync(outEnv, "utf8");
  const secretRe =
    /^(?:export\s+)?(SESSION_SECRET|DATABASE_URL|DIRECT_URL|GEMINI_API_KEY|DEEPGRAM_API_KEY|NEXT_PUBLIC_DEEPGRAM_API_KEY|OPENROUTER_API_KEY|GOOGLE_CLIENT_SECRET|GOOGLE_TOKEN_SECRET)\s*=\s*["']?([^"'\r\n]*)["']?\s*$/gm;
  for (const m of envText.matchAll(secretRe)) {
    if (m[2] && m[2].trim().length > 0) {
      bocor.push(`pack-next/.env masih memuat nilai untuk ${m[1]}`);
    }
  }
}
if (fs.existsSync(path.join(out, "public", "uploads"))) bocor.push("public/uploads ikut terbungkus");
try {
  checkRepoSecrets({ root });
} catch (err) {
  bocor.push(err && err.message ? err.message : String(err));
}
if (bocor.length && !BAKE_ENV) {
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
