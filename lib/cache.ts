import { promises as fs } from "node:fs";
import path from "node:path";

// Cache lokal (bukan DB) untuk data yang sering dibaca tapi jarang berubah.
// Di app desktop, folder ini = %APPDATA%\lockin-mvp\cache (dioper lewat
// LOCAL_CACHE_DIR); saat dev jatuh ke .cache-local di root repo.
//
// Aturan: cache ini SELALU cermin dari DB, bukan sumber kebenaran. Aman dihapus
// kapan saja — app akan membacanya ulang dari database.

const AKAR = process.env.LOCAL_CACHE_DIR || path.join(process.cwd(), ".cache-local");

function aman(s: string) {
  return String(s).replace(/[^a-zA-Z0-9._-]/g, "_").slice(0, 120);
}

function berkas(userId: string, kunci: string) {
  return path.join(AKAR, aman(userId), aman(kunci) + ".json");
}

type Bungkus = { dibuat: number; nilai: unknown };

export async function bacaCache<T>(userId: string, kunci: string, ttlMs: number): Promise<{ nilai: T; umur: number } | null> {
  try {
    const isi = JSON.parse(await fs.readFile(berkas(userId, kunci), "utf8")) as Bungkus;
    const umur = Date.now() - Number(isi.dibuat || 0);
    if (umur > ttlMs) return null;
    return { nilai: isi.nilai as T, umur };
  } catch {
    return null;
  }
}

export async function tulisCache(userId: string, kunci: string, nilai: unknown) {
  try {
    const f = berkas(userId, kunci);
    await fs.mkdir(path.dirname(f), { recursive: true });
    await fs.writeFile(f, JSON.stringify({ dibuat: Date.now(), nilai }), "utf8");
  } catch {
    // cache gagal ditulis bukan alasan menggagalkan permintaan pengguna
  }
}

export async function hapusCache(userId: string, ...kunci: string[]) {
  await Promise.all(
    kunci.map((k) => fs.rm(berkas(userId, k), { force: true }).catch(() => {}))
  );
}

// Ambil dari cache bila masih segar; kalau tidak, hitung lalu simpan.
export async function ambilSegar<T>(userId: string, kunci: string, ttlMs: number, hitung: () => Promise<T>): Promise<T> {
  const ada = await bacaCache<T>(userId, kunci, ttlMs);
  if (ada) return ada.nilai;
  const nilai = await hitung();
  await tulisCache(userId, kunci, nilai);
  return nilai;
}
