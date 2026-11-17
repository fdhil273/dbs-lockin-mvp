"use client";

import { useEffect, useState } from "react";

// Saklar tampilkan pill/island di desktop (dibaca app Electron tiap 20 detik).
export default function PillSetting() {
  const [aktif, setAktif] = useState(true);
  const [sibuk, setSibuk] = useState(true);
  const [build, setBuild] = useState<string | null>(null);

  useEffect(() => {
    fetch("/api/prefs")
      .then((r) => r.json())
      .then((j) => setAktif(j.pillAktif !== false))
      .catch(() => {})
      .finally(() => setSibuk(false));
    fetch("/api/versi")
      .then((r) => r.json())
      .then((j) => {
        if (j.build) {
          setBuild(
            new Date(j.build).toLocaleString("id-ID", {
              day: "numeric", month: "short", year: "numeric", hour: "2-digit", minute: "2-digit",
            })
          );
        }
      })
      .catch(() => {});
  }, []);

  const ubah = async () => {
    const baru = !aktif;
    setAktif(baru);
    setSibuk(true);
    await fetch("/api/prefs", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ pillAktif: baru }),
    }).catch(() => setAktif(!baru));
    setSibuk(false);
  };

  return (
    <div className="mt-6 bg-white rounded-2xl border border-gray-100 shadow-sm p-6">
      <div className="flex items-start justify-between gap-6">
        <div>
          <h3 className="text-sm font-extrabold text-gray-900">Pill di desktop</h3>
          <p className="text-xs text-gray-500 mt-1 max-w-md">
            Pill kecil di atas layar untuk bicara cepat, kalender, dan notifikasi. Matikan kalau tak ingin
            pill muncul saat app dibuka.
          </p>
        </div>
        <button
          onClick={ubah}
          disabled={sibuk}
          aria-pressed={aktif}
          className={`relative w-14 h-7 rounded-full transition-colors shrink-0 ${aktif ? "bg-[#2e42a5]" : "bg-gray-300"} ${sibuk ? "opacity-60" : ""}`}
        >
          <span
            className={`absolute top-1 w-5 h-5 rounded-full bg-white shadow transition-all ${aktif ? "left-8" : "left-1"}`}
          />
        </button>
      </div>
      <p className="text-[11px] text-gray-400 mt-2">Versi terpasang: <b className="text-gray-500">{build || "mengecek…"}</b></p>
      <p className="text-[11px] text-gray-400 mt-3">
        Perubahan berlaku dalam ±20 detik (atau langsung saat app dibuka ulang). Tombol Ctrl+Space tetap
        bisa memunculkan pill kapan saja.
      </p>
    </div>
  );
}
