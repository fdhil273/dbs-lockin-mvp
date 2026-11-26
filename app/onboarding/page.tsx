"use client";

import { useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { Cpu, Cloud, GraduationCap, Briefcase, Store, User, Mic, CalendarDays, FileText, Keyboard, Loader2, CheckCircle2, ArrowRight } from "lucide-react";
import { saveAiSettings } from "@/app/actions/ai-settings";
import { simpanPersona, statusAwal } from "@/app/actions/onboarding";
import { useAppPrefs } from "@/components/AppPreferencesProvider";

export default function OnboardingPage() {
  const { lang } = useAppPrefs();
  const tr = (idText: string, enText: string) => (lang === "en" ? enText : idText);

  const PERAN = [
    { id: "pelajar", label: tr("Pelajar / Mahasiswa", "Student"), ket: tr("Tugas, ujian, jadwal kelas, catatan belajar", "Tasks, exams, class schedules, study notes"), icon: GraduationCap },
    { id: "pekerja", label: tr("Pekerja", "Professional"), ket: tr("Rapat, deadline, transkrip meeting, keuangan proyek", "Meetings, deadlines, transcripts, project finances"), icon: Briefcase },
    { id: "wirausaha", label: tr("Wirausaha", "Entrepreneur"), ket: tr("Proyek klien, arus kas, target tabungan", "Client projects, cash flow, savings targets"), icon: Store },
    { id: "lainnya", label: tr("Lainnya", "Other"), ket: tr("Bebas — semua fitur tetap terbuka", "Flexible — all features remain unlocked"), icon: User },
  ];

  const PANDUAN = [
    { icon: Keyboard, judul: "Ctrl + Space", ket: tr("Memunculkan / menyembunyikan pill di atas layar, kapan saja tanpa buka app.", "Show / hide the floating pill anywhere without opening the main app.") },
    { icon: Mic, judul: tr("Bicara di pill", "Speak in the pill"), ket: tr("Tekan tombol bicara, ucapkan \"besok jam 9 belajar kimia\" — langsung jadi tugas. Bisa juga ketik.", "Press talk and say \"study chemistry tomorrow at 9\" — turns straight into a task. Typing works too.") },
    { icon: CalendarDays, judul: tr("Kalender & tugas", "Calendar & tasks"), ket: tr("Tab Kalender menampilkan sebulan penuh; centang tugas yang selesai supaya hilang dari daftar.", "The Calendar tab shows a full month; check off tasks to clear them from your list.") },
    { icon: FileText, judul: tr("Rapat jadi catatan", "Meetings to notes"), ket: tr("Tombol rapat merekam (mic atau suara sistem), lalu ringkasan + transkrip otomatis masuk Notes.", "Record meetings (mic or system audio) and summaries + transcripts save automatically to Notes.") },
  ];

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
      <div className="min-h-screen grid place-items-center bg-[#F8F9FB] dark:bg-[#0B101B]">
        <Loader2 className="w-6 h-6 animate-spin text-galaxy/40 dark:text-slate-400" />
      </div>
    );
  }

  return (
    <div className="min-h-screen bg-[#F8F9FB] dark:bg-[#0B101B] flex items-center justify-center p-6">
      <div className="w-full max-w-2xl bg-white dark:bg-[#111827] rounded-3xl shadow-xl border border-gray-100 dark:border-slate-800 p-8">
        {/* kemajuan */}
        <div className="flex items-center gap-2 mb-8">
          {[tr("Mesin AI", "AI Engine"), tr("Peran", "Role"), tr("Panduan", "Guide")].map((n, i) => (
            <div key={n} className="flex items-center gap-2">
              <span className={`w-6 h-6 rounded-full text-[11px] font-bold grid place-items-center ${i <= langkah ? "bg-galaxy dark:bg-blue-600 text-white" : "bg-gray-100 dark:bg-slate-800 text-gray-400 dark:text-slate-500"}`}>
                {i < langkah ? "✓" : i + 1}
              </span>
              <span className={`text-xs font-bold ${i <= langkah ? "text-galaxy dark:text-slate-100" : "text-gray-400 dark:text-slate-500"}`}>{n}</span>
              {i < 2 && <span className="w-8 h-px bg-gray-200 dark:bg-slate-700" />}
            </div>
          ))}
        </div>

        {langkah === 0 && (
          <>
            <h1 className="text-xl font-extrabold text-galaxy dark:text-slate-100">{tr("Mau pakai mesin AI yang mana?", "Which AI engine do you want to use?")}</h1>
            <p className="text-sm text-gray-500 dark:text-slate-400 mt-1 mb-6">{tr("Bisa diubah nanti di Setting. Kalau ragu, pilih yang bawaan.", "You can change this later in Settings. If unsure, choose the default.")}</p>

            <div className="space-y-3">
              <button onClick={() => setProvider("gemini")} className={`w-full text-left p-4 rounded-2xl border-2 transition cursor-pointer ${provider === "gemini" ? "border-galaxy dark:border-blue-500 bg-galaxy/5 dark:bg-blue-950/40" : "border-gray-100 dark:border-slate-800 hover:border-gray-200 dark:hover:border-slate-700"}`}>
                <div className="flex items-center gap-3">
                  <Cloud className="w-5 h-5 text-galaxy dark:text-blue-400" />
                  <div className="flex-1">
                    <p className="font-bold text-sm text-galaxy dark:text-slate-100">{tr("Bawaan (daring)", "Default (cloud)")}</p>
                    <p className="text-xs text-gray-500 dark:text-slate-400">{tr("Langsung jalan, tak perlu pasang apa pun. Butuh internet.", "Ready out of the box, no setup required. Needs internet.")}</p>
                  </div>
                  {provider === "gemini" && <CheckCircle2 className="w-5 h-5 text-galaxy dark:text-blue-400" />}
                </div>
              </button>

              <button onClick={() => setProvider("lokal")} className={`w-full text-left p-4 rounded-2xl border-2 transition cursor-pointer ${provider === "lokal" ? "border-galaxy dark:border-blue-500 bg-galaxy/5 dark:bg-blue-950/40" : "border-gray-100 dark:border-slate-800 hover:border-gray-200 dark:hover:border-slate-700"}`}>
                <div className="flex items-center gap-3">
                  <Cpu className="w-5 h-5 text-galaxy dark:text-blue-400" />
                  <div className="flex-1">
                    <p className="font-bold text-sm text-galaxy dark:text-slate-100">{tr("AI lokal di laptop", "Local AI on laptop")}</p>
                    <p className="text-xs text-gray-500 dark:text-slate-400">{tr("Gratis & tanpa internet, tapi harus menjalankan server model sendiri.", "Free & offline, requires running your own local model server.")}</p>
                  </div>
                  {provider === "lokal" && <CheckCircle2 className="w-5 h-5 text-galaxy dark:text-blue-400" />}
                </div>
              </button>

              {provider === "lokal" && (
                <div className="grid grid-cols-1 md:grid-cols-2 gap-3 pt-1">
                  <div>
                    <label className="block text-[11px] font-bold text-gray-500 dark:text-slate-400 mb-1">{tr("Alamat server", "Server URL")}</label>
                    <input value={baseUrl} onChange={(e) => setBaseUrl(e.target.value)} className="w-full px-3 py-2 rounded-xl border border-gray-200 dark:border-slate-700 bg-white dark:bg-slate-800 text-gray-900 dark:text-slate-100 text-xs" />
                  </div>
                  <div>
                    <label className="block text-[11px] font-bold text-gray-500 dark:text-slate-400 mb-1">{tr("Nama model", "Model name")}</label>
                    <input value={model} onChange={(e) => setModel(e.target.value)} className="w-full px-3 py-2 rounded-xl border border-gray-200 dark:border-slate-700 bg-white dark:bg-slate-800 text-gray-900 dark:text-slate-100 text-xs" />
                  </div>
                </div>
              )}
            </div>

            {pesan && <p className="text-xs font-bold text-red-500 dark:text-red-400 mt-3">{pesan}</p>}
            <div className="mt-7 flex justify-end">
              <button onClick={simpanMesin} disabled={sibuk} className="bg-galaxy dark:bg-blue-600 dark:hover:bg-blue-500 text-white px-6 py-3 rounded-xl font-bold text-sm flex items-center gap-2 disabled:opacity-60 cursor-pointer">
                {sibuk ? <Loader2 className="w-4 h-4 animate-spin" /> : null} {tr("Lanjut", "Continue")} <ArrowRight className="w-4 h-4" />
              </button>
            </div>
          </>
        )}

        {langkah === 1 && (
          <>
            <h1 className="text-xl font-extrabold text-galaxy dark:text-slate-100">{tr("Kamu pakai LockIn untuk apa?", "What will you use LockIn for?")}</h1>
            <p className="text-sm text-gray-500 dark:text-slate-400 mt-1 mb-6">{tr("Supaya contoh & panduan lebih pas. Tak mengunci fitur apa pun.", "Helps tailor examples & tips. All features stay unlocked.")}</p>

            <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
              {PERAN.map((p) => {
                const Ikon = p.icon;
                const on = peran === p.id;
                return (
                  <button key={p.id} onClick={() => setPeran(p.id)} className={`text-left p-4 rounded-2xl border-2 transition cursor-pointer ${on ? "border-galaxy dark:border-blue-500 bg-galaxy/5 dark:bg-blue-950/40" : "border-gray-100 dark:border-slate-800 hover:border-gray-200 dark:hover:border-slate-700"}`}>
                    <Ikon className={`w-5 h-5 mb-2 ${on ? "text-galaxy dark:text-blue-400" : "text-gray-400 dark:text-slate-500"}`} />
                    <p className="font-bold text-sm text-galaxy dark:text-slate-100">{p.label}</p>
                    <p className="text-[11px] text-gray-500 dark:text-slate-400 mt-0.5">{p.ket}</p>
                  </button>
                );
              })}
            </div>

            {pesan && <p className="text-xs font-bold text-red-500 dark:text-red-400 mt-3">{pesan}</p>}
            <div className="mt-7 flex justify-between">
              <button onClick={() => setLangkah(0)} className="text-xs font-bold text-gray-400 dark:text-slate-400 hover:text-galaxy dark:hover:text-slate-200 cursor-pointer">{tr("← kembali", "← back")}</button>
              <button onClick={simpanPeran} disabled={sibuk} className="bg-galaxy dark:bg-blue-600 dark:hover:bg-blue-500 text-white px-6 py-3 rounded-xl font-bold text-sm flex items-center gap-2 disabled:opacity-60 cursor-pointer">
                {sibuk ? <Loader2 className="w-4 h-4 animate-spin" /> : null} {tr("Lanjut", "Continue")} <ArrowRight className="w-4 h-4" />
              </button>
            </div>
          </>
        )}

        {langkah === 2 && (
          <>
            <h1 className="text-xl font-extrabold text-galaxy dark:text-slate-100">{tr("4 hal yang bikin beda", "4 things that set LockIn apart")}</h1>
            <p className="text-sm text-gray-500 dark:text-slate-400 mt-1 mb-6">{tr("Sisanya sama seperti aplikasi biasa — semua bisa diakses dari sidebar.", "Everything else works intuitively — accessible from the sidebar.")}</p>

            <div className="space-y-3">
              {PANDUAN.map((g) => {
                const Ikon = g.icon;
                return (
                  <div key={g.judul} className="flex gap-3 p-4 rounded-2xl bg-[#F8F9FB] dark:bg-slate-800/70 border border-gray-100 dark:border-slate-700">
                    <Ikon className="w-5 h-5 text-galaxy dark:text-blue-400 shrink-0 mt-0.5" />
                    <div>
                      <p className="font-bold text-sm text-galaxy dark:text-slate-100">{g.judul}</p>
                      <p className="text-xs text-gray-500 dark:text-slate-400 mt-0.5">{g.ket}</p>
                    </div>
                  </div>
                );
              })}
            </div>

            <div className="mt-7 flex justify-between items-center">
              <button onClick={() => setLangkah(1)} className="text-xs font-bold text-gray-400 dark:text-slate-400 hover:text-galaxy dark:hover:text-slate-200 cursor-pointer">{tr("← kembali", "← back")}</button>
              <button onClick={selesai} className="bg-galaxy dark:bg-blue-600 dark:hover:bg-blue-500 text-white px-7 py-3 rounded-xl font-bold text-sm flex items-center gap-2 cursor-pointer">
                {tr("Mulai pakai LockIn", "Start using LockIn")} <ArrowRight className="w-4 h-4" />
              </button>
            </div>
          </>
        )}
      </div>
    </div>
  );
}
