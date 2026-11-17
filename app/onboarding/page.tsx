"use client";

import { useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { Cpu, Cloud, GraduationCap, Briefcase, Store, User, Mic, CalendarDays, FileText, Keyboard, Loader2, CheckCircle2, ArrowRight } from "lucide-react";
import { saveAiSettings } from "@/app/actions/ai-settings";
import { simpanPersona, statusAwal } from "@/app/actions/onboarding";

const PERAN = [
  { id: "pelajar", label: "Pelajar / Mahasiswa", ket: "Tugas, ujian, jadwal kelas, catatan belajar", icon: GraduationCap },
  { id: "pekerja", label: "Pekerja", ket: "Rapat, deadline, transkrip meeting, keuangan proyek", icon: Briefcase },
  { id: "wirausaha", label: "Wirausaha", ket: "Proyek klien, arus kas, target tabungan", icon: Store },
  { id: "lainnya", label: "Lainnya", ket: "Bebas — semua fitur tetap terbuka", icon: User },
];

const PANDUAN = [
  { icon: Keyboard, judul: "Ctrl + Space", ket: "Memunculkan / menyembunyikan pill di atas layar, kapan saja tanpa buka app." },
  { icon: Mic, judul: "Bicara di pill", ket: "Tekan tombol bicara, ucapkan \"besok jam 9 belajar kimia\" — langsung jadi tugas. Bisa juga ketik." },
  { icon: CalendarDays, judul: "Kalender & tugas", ket: "Tab Kalender menampilkan sebulan penuh; centang tugas yang selesai supaya hilang dari daftar." },
  { icon: FileText, judul: "Rapat jadi catatan", ket: "Tombol rapat merekam (mic atau suara sistem), lalu ringkasan + transkrip otomatis masuk Notes." },
];

export default function OnboardingPage() {
  const router = useRouter();
  const [langkah, setLangkah] = useState(0);
  const [siap, setSiap] = useState(false);
  const [provider, setProvider] = useState<"gemini" | "lokal">("gemini");
  const [baseUrl, setBaseUrl] = useState("http://127.0.0.1:8080");
  const [model, setModel] = useState("local");
  const [peran, setPeran] = useState("pelajar");
  const [sibuk, setSibuk] = useState(false);
  const [pesan, setPesan] = useState("");

  useEffect(() => {
    statusAwal().then((s) => {
      if (!s.masuk) router.replace("/login");
      setSiap(true);
    }).catch(() => setSiap(true));
  }, [router]);

  const simpanMesin = async () => {
    setSibuk(true);
    setPesan("");
    const r = await saveAiSettings({ provider, baseUrl, model });
    setSibuk(false);
    if (!r.success) { setPesan(r.error || "Gagal menyimpan mesin AI"); return; }
    setLangkah(1);
  };

  const simpanPeran = async () => {
    setSibuk(true);
    const r = await simpanPersona(peran);
    setSibuk(false);
    if (!r.success) { setPesan(r.error || "Gagal menyimpan"); return; }
    setLangkah(2);
  };

  const selesai = () => router.replace("/dashboard");

  if (!siap) {
    return (
      <div className="min-h-screen grid place-items-center bg-[#F8F9FB]">
        <Loader2 className="w-6 h-6 animate-spin text-galaxy/40" />
      </div>
    );
  }

  return (
    <div className="min-h-screen bg-[#F8F9FB] flex items-center justify-center p-6">
      <div className="w-full max-w-2xl bg-white rounded-3xl shadow-xl border border-gray-100 p-8">
        {/* kemajuan */}
        <div className="flex items-center gap-2 mb-8">
          {["Mesin AI", "Peran", "Panduan"].map((n, i) => (
            <div key={n} className="flex items-center gap-2">
              <span className={`w-6 h-6 rounded-full text-[11px] font-bold grid place-items-center ${i <= langkah ? "bg-galaxy text-white" : "bg-gray-100 text-gray-400"}`}>
                {i < langkah ? "✓" : i + 1}
              </span>
              <span className={`text-xs font-bold ${i <= langkah ? "text-galaxy" : "text-gray-400"}`}>{n}</span>
              {i < 2 && <span className="w-8 h-px bg-gray-200" />}
            </div>
          ))}
        </div>

        {langkah === 0 && (
          <>
            <h1 className="text-xl font-extrabold text-galaxy">Mau pakai mesin AI yang mana?</h1>
            <p className="text-sm text-gray-500 mt-1 mb-6">Bisa diubah nanti di Setting. Kalau ragu, pilih yang bawaan.</p>

            <div className="space-y-3">
              <button onClick={() => setProvider("gemini")} className={`w-full text-left p-4 rounded-2xl border-2 transition ${provider === "gemini" ? "border-galaxy bg-galaxy/5" : "border-gray-100 hover:border-gray-200"}`}>
                <div className="flex items-center gap-3">
                  <Cloud className="w-5 h-5 text-galaxy" />
                  <div className="flex-1">
                    <p className="font-bold text-sm text-galaxy">Bawaan (daring)</p>
                    <p className="text-xs text-gray-500">Langsung jalan, tak perlu pasang apa pun. Butuh internet.</p>
                  </div>
                  {provider === "gemini" && <CheckCircle2 className="w-5 h-5 text-galaxy" />}
                </div>
              </button>

              <button onClick={() => setProvider("lokal")} className={`w-full text-left p-4 rounded-2xl border-2 transition ${provider === "lokal" ? "border-galaxy bg-galaxy/5" : "border-gray-100 hover:border-gray-200"}`}>
                <div className="flex items-center gap-3">
                  <Cpu className="w-5 h-5 text-galaxy" />
                  <div className="flex-1">
                    <p className="font-bold text-sm text-galaxy">AI lokal di laptop</p>
                    <p className="text-xs text-gray-500">Gratis & tanpa internet, tapi harus menjalankan server model sendiri.</p>
                  </div>
                  {provider === "lokal" && <CheckCircle2 className="w-5 h-5 text-galaxy" />}
                </div>
              </button>

              {provider === "lokal" && (
                <div className="grid grid-cols-1 md:grid-cols-2 gap-3 pt-1">
                  <div>
                    <label className="block text-[11px] font-bold text-gray-500 mb-1">Alamat server</label>
                    <input value={baseUrl} onChange={(e) => setBaseUrl(e.target.value)} className="w-full px-3 py-2 rounded-xl border border-gray-200 text-xs" />
                  </div>
                  <div>
                    <label className="block text-[11px] font-bold text-gray-500 mb-1">Nama model</label>
                    <input value={model} onChange={(e) => setModel(e.target.value)} className="w-full px-3 py-2 rounded-xl border border-gray-200 text-xs" />
                  </div>
                </div>
              )}
            </div>

            {pesan && <p className="text-xs font-bold text-red-500 mt-3">{pesan}</p>}
            <div className="mt-7 flex justify-end">
              <button onClick={simpanMesin} disabled={sibuk} className="bg-galaxy text-white px-6 py-3 rounded-xl font-bold text-sm flex items-center gap-2 disabled:opacity-60">
                {sibuk ? <Loader2 className="w-4 h-4 animate-spin" /> : null} Lanjut <ArrowRight className="w-4 h-4" />
              </button>
            </div>
          </>
        )}

        {langkah === 1 && (
          <>
            <h1 className="text-xl font-extrabold text-galaxy">Kamu pakai LockIn untuk apa?</h1>
            <p className="text-sm text-gray-500 mt-1 mb-6">Supaya contoh & panduan lebih pas. Tak mengunci fitur apa pun.</p>

            <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
              {PERAN.map((p) => {
                const Ikon = p.icon;
                const on = peran === p.id;
                return (
                  <button key={p.id} onClick={() => setPeran(p.id)} className={`text-left p-4 rounded-2xl border-2 transition ${on ? "border-galaxy bg-galaxy/5" : "border-gray-100 hover:border-gray-200"}`}>
                    <Ikon className={`w-5 h-5 mb-2 ${on ? "text-galaxy" : "text-gray-400"}`} />
                    <p className="font-bold text-sm text-galaxy">{p.label}</p>
                    <p className="text-[11px] text-gray-500 mt-0.5">{p.ket}</p>
                  </button>
                );
              })}
            </div>

            {pesan && <p className="text-xs font-bold text-red-500 mt-3">{pesan}</p>}
            <div className="mt-7 flex justify-between">
              <button onClick={() => setLangkah(0)} className="text-xs font-bold text-gray-400 hover:text-galaxy">← kembali</button>
              <button onClick={simpanPeran} disabled={sibuk} className="bg-galaxy text-white px-6 py-3 rounded-xl font-bold text-sm flex items-center gap-2 disabled:opacity-60">
                {sibuk ? <Loader2 className="w-4 h-4 animate-spin" /> : null} Lanjut <ArrowRight className="w-4 h-4" />
              </button>
            </div>
          </>
        )}

        {langkah === 2 && (
          <>
            <h1 className="text-xl font-extrabold text-galaxy">4 hal yang bikin beda</h1>
            <p className="text-sm text-gray-500 mt-1 mb-6">Sisanya sama seperti aplikasi biasa — semua bisa diakses dari sidebar.</p>

            <div className="space-y-3">
              {PANDUAN.map((g) => {
                const Ikon = g.icon;
                return (
                  <div key={g.judul} className="flex gap-3 p-4 rounded-2xl bg-[#F8F9FB] border border-gray-100">
                    <Ikon className="w-5 h-5 text-galaxy shrink-0 mt-0.5" />
                    <div>
                      <p className="font-bold text-sm text-galaxy">{g.judul}</p>
                      <p className="text-xs text-gray-500 mt-0.5">{g.ket}</p>
                    </div>
                  </div>
                );
              })}
            </div>

            <div className="mt-7 flex justify-between items-center">
              <button onClick={() => setLangkah(1)} className="text-xs font-bold text-gray-400 hover:text-galaxy">← kembali</button>
              <button onClick={selesai} className="bg-galaxy text-white px-7 py-3 rounded-xl font-bold text-sm flex items-center gap-2">
                Mulai pakai LockIn <ArrowRight className="w-4 h-4" />
              </button>
            </div>
          </>
        )}
      </div>
    </div>
  );
}
