"use client";

import { useEffect, useRef, useState, useTransition } from "react";
import { Wallet, ArrowDownLeft, ArrowUpRight, Target, Trash2, Plus, Loader2, Camera, Pencil, X } from "lucide-react";
import {
  getFinances,
  getFinanceProjects,
  getFinanceTargets,
  addFinance,
  editFinance,
  deleteFinance,
  setFinanceTarget,
  deleteFinanceTarget,
} from "@/app/actions/finance";

const rupiah = (n: number) =>
  new Intl.NumberFormat("id-ID", { style: "currency", currency: "IDR", maximumFractionDigits: 0 }).format(n);

export default function KeuanganPage() {
  const [rows, setRows] = useState<any[]>([]);
  const [targets, setTargets] = useState<any[]>([]);
  const [loading, setLoading] = useState(true);
  const [isPending, startTransition] = useTransition();

  const [form, setForm] = useState({ type: "OUT", amount: "", description: "", date: "", projectId: "", kategori: "lain-lain", akun: "tunai" });
  const strukRef = useRef<HTMLInputElement | null>(null);
  const [scanSibuk, setScanSibuk] = useState(false);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [projects, setProjects] = useState<any[]>([]);
  const [tForm, setTForm] = useState({ name: "", amount: "", deadline: "" });
  const [msg, setMsg] = useState("");

  const load = async () => {
    setLoading(true);
    const [f, t, p] = await Promise.all([getFinances(), getFinanceTargets(), getFinanceProjects()]);
    setRows(f);
    setTargets(t);
    setProjects(p);
    setLoading(false);
  };

  useEffect(() => { load(); }, []);

  const masuk = rows.filter((r) => r.type === "IN").reduce((a, r) => a + r.amount, 0);
  const keluar = rows.filter((r) => r.type === "OUT").reduce((a, r) => a + r.amount, 0);
  const saldo = masuk - keluar;

  // Grafik 6 bulan terakhir (masuk vs keluar) + rincian pengeluaran per kategori.
  const bulanan: { label: string; masuk: number; keluar: number }[] = [];
  for (let i = 5; i >= 0; i--) {
    const d = new Date();
    d.setDate(1);
    d.setMonth(d.getMonth() - i);
    const kunci = d.getFullYear() + "-" + d.getMonth();
    const isi = rows.filter((r) => {
      const t = new Date(r.date);
      return t.getFullYear() + "-" + t.getMonth() === kunci;
    });
    bulanan.push({
      label: d.toLocaleDateString("id-ID", { month: "short" }),
      masuk: isi.filter((r) => r.type === "IN").reduce((a, r) => a + r.amount, 0),
      keluar: isi.filter((r) => r.type === "OUT").reduce((a, r) => a + r.amount, 0),
    });
  }
  const maksBulan = Math.max(1, ...bulanan.map((b) => Math.max(b.masuk, b.keluar)));

  const perKategori: { nama: string; total: number }[] = [];
  rows.filter((r) => r.type === "OUT").forEach((r) => {
    const nama = r.kategori || "lain-lain";
    const ada = perKategori.find((x) => x.nama === nama);
    if (ada) ada.total += r.amount;
    else perKategori.push({ nama, total: r.amount });
  });
  perKategori.sort((a, b) => b.total - a.total);
  const totalKeluar = Math.max(1, perKategori.reduce((a, x) => a + x.total, 0));

  const simpan = () => {
    setMsg("");
    startTransition(async () => {
      if (editingId) {
        const r = await editFinance(editingId, {
          type: form.type,
          amount: Number(form.amount),
          description: form.description,
          dateStr: form.date,
          projectId: form.projectId,
          kategori: form.kategori,
          akun: form.akun,
        });
        if (r?.error) return setMsg(r.error);
        setMsg("Transaksi diperbarui.");
        setEditingId(null);
        setForm({ ...form, amount: "", description: "" });
        await load();
        return;
      }
      const r = await addFinance(form.type, Number(form.amount), form.description, form.date, form.projectId, form.kategori, form.akun);
      if (r?.error) return setMsg(r.error);
      setForm({ ...form, amount: "", description: "" });
      await load();
    });
  };

  const mulaiEdit = (r: any) => {
    setEditingId(r.id);
    setForm({
      type: r.type,
      amount: String(r.amount),
      description: r.description || "",
      date: r.date ? new Date(r.date).toISOString().slice(0, 10) : "",
      projectId: r.projectId || "",
      kategori: r.kategori || "lain-lain",
      akun: r.akun || "tunai",
    });
    setMsg("");
    window.scrollTo({ top: 0, behavior: "smooth" });
  };

  const batalEdit = () => {
    setEditingId(null);
    setForm({ type: "OUT", amount: "", description: "", date: "", projectId: "", kategori: "lain-lain", akun: "tunai" });
    setMsg("");
  };

  const simpanTarget = () => {
    setMsg("");
    startTransition(async () => {
      const r = await setFinanceTarget(tForm.name, Number(tForm.amount), tForm.deadline);
      if (r?.error) return setMsg(r.error);
      setTForm({ name: "", amount: "", deadline: "" });
      await load();
    });
  };

  const scanStruk = async (file?: File | null) => {
    if (!file) return;
    setScanSibuk(true);
    setMsg("");
    try {
      const r = await fetch("/api/finance/struk", { method: "POST", headers: { "Content-Type": file.type || "image/jpeg" }, body: file });
      const j = await r.json();
      if (!r.ok) { setMsg(j.error || "Struk gagal dibaca."); return; }
      setForm({
        ...form,
        type: j.jenis,
        amount: j.nominal ? String(j.nominal) : form.amount,
        description: j.keterangan || form.description,
        date: j.tanggal || form.date,
        kategori: j.kategori || form.kategori,
      });
      setMsg("Struk terbaca: " + (j.keterangan || "-") + " · Rp " + (j.nominal || 0).toLocaleString("id-ID"));
    } catch (e: any) {
      setMsg("Gagal: " + String(e?.message || e));
    }
    setScanSibuk(false);
  };

  const hapus = (id: string) => startTransition(async () => { await deleteFinance(id); await load(); });
  const hapusTarget = (id: string) => startTransition(async () => { await deleteFinanceTarget(id); await load(); });

  return (
    <div className="p-6 max-w-5xl mx-auto space-y-6">
      <header className="flex items-center gap-3">
        <Wallet className="text-planetary" size={26} />
        <div>
          <h1 className="text-2xl font-semibold text-galaxy">Keuangan</h1>
          <p className="text-sm text-galaxy/60">Pemasukan, pengeluaran, dan target tabungan</p>
        </div>
      </header>

      {(() => {
        const bulanIni = new Date().getMonth();
        const thnIni = new Date().getFullYear();
        const bulan = (r: any) => new Date(r.date).getMonth() === bulanIni && new Date(r.date).getFullYear() === thnIni;
        const masukBulan = rows.filter((r) => r.type === "IN" && bulan(r)).reduce((a, r) => a + r.amount, 0);
        const keluarBulan = rows.filter((r) => r.type === "OUT" && bulan(r)).reduce((a, r) => a + r.amount, 0);

        return (
          <div className="grid grid-cols-1 lg:grid-cols-3 gap-4">
            {/* saldo */}
            <div className="rounded-3xl bg-[#0f172a] text-white p-6 flex flex-col justify-between min-h-[150px]">
              <div className="flex items-center justify-between">
                <p className="text-[10px] uppercase tracking-[0.18em] text-white/50">Saldo saat ini</p>
                <Wallet size={16} className="text-white/30" />
              </div>
              <p className="text-[26px] font-extrabold tracking-tight mt-2">{rupiah(saldo)}</p>
              <div className="flex gap-4 mt-4 text-[11px]">
                <span className="flex items-center gap-1 text-emerald-300"><ArrowDownLeft size={12} /> {rupiah(masuk)}</span>
                <span className="flex items-center gap-1 text-rose-300"><ArrowUpRight size={12} /> {rupiah(keluar)}</span>
              </div>
            </div>

            {/* KPI 2x2 */}
            <div className="grid grid-cols-2 gap-3">
              <div className="rounded-2xl bg-white border border-planetary/10 p-4">
                <p className="text-[10px] font-bold uppercase tracking-wider text-galaxy/40">Masuk bulan ini</p>
                <p className="text-sm font-extrabold text-emerald-600 mt-1">{rupiah(masukBulan)}</p>
              </div>
              <div className="rounded-2xl bg-white border border-planetary/10 p-4">
                <p className="text-[10px] font-bold uppercase tracking-wider text-galaxy/40">Keluar bulan ini</p>
                <p className="text-sm font-extrabold text-rose-600 mt-1">{rupiah(keluarBulan)}</p>
              </div>
              <div className="rounded-2xl bg-white border border-planetary/10 p-4">
                <p className="text-[10px] font-bold uppercase tracking-wider text-galaxy/40">Transaksi</p>
                <p className="text-sm font-extrabold text-galaxy mt-1">{rows.length} catatan</p>
              </div>
              <div className="rounded-2xl bg-white border border-planetary/10 p-4">
                <p className="text-[10px] font-bold uppercase tracking-wider text-galaxy/40">Selisih bulan ini</p>
                <p className={`text-sm font-extrabold mt-1 ${masukBulan - keluarBulan >= 0 ? "text-emerald-600" : "text-rose-600"}`}>
                  {rupiah(masukBulan - keluarBulan)}
                </p>
              </div>
            </div>

            {/* grafik 6 bulan */}
            <div className="rounded-2xl bg-white border border-planetary/10 p-4">
              <div className="flex items-center justify-between mb-2">
                <p className="text-[10px] font-bold uppercase tracking-wider text-galaxy/40">6 bulan terakhir</p>
                <span className="flex gap-3 text-[10px] text-galaxy/40">
                  <span className="flex items-center gap-1"><i className="w-2 h-2 rounded bg-emerald-400 inline-block" />masuk</span>
                  <span className="flex items-center gap-1"><i className="w-2 h-2 rounded bg-rose-400 inline-block" />keluar</span>
                </span>
              </div>
              <div className="flex items-end gap-2 h-28">
                {bulanan.map((b) => (
                  <div key={b.label} className="flex-1 flex flex-col items-center gap-1">
                    <div className="flex items-end gap-1 h-20">
                      <div className="w-2.5 rounded-t bg-emerald-400" style={{ height: Math.max(2, (b.masuk / maksBulan) * 76) }} title={"Masuk " + rupiah(b.masuk)} />
                      <div className="w-2.5 rounded-t bg-rose-400" style={{ height: Math.max(2, (b.keluar / maksBulan) * 76) }} title={"Keluar " + rupiah(b.keluar)} />
                    </div>
                    <span className="text-[9px] text-galaxy/40">{b.label}</span>
                  </div>
                ))}
              </div>
            </div>
          </div>
        );
      })()}
      <section className="rounded-2xl bg-paper-surface border border-planetary/10 p-5">
        {perKategori.length > 0 && (() => {
          const warna = ["#6f5bff", "#22c55e", "#f59e0b", "#ef4444", "#06b6d4", "#a855f7", "#64748b"];
          const total = perKategori.reduce((a, k) => a + k.total, 0) || 1;
          const R = 42, C = 2 * Math.PI * R;
          let geser = 0;
          return (
            <div className="mt-4 pt-4 border-t border-planetary/10">
              <p className="text-xs font-medium text-galaxy/70 mb-3">Pengeluaran per kategori</p>
              <div className="flex flex-wrap items-center gap-6">
                <svg viewBox="0 0 120 120" className="w-36 h-36 shrink-0">
                  <circle cx="60" cy="60" r={R} fill="none" stroke="#eceef5" strokeWidth="16" />
                  {perKategori.map((k, i) => {
                    const panjang = (k.total / total) * C;
                    const el = (
                      <circle
                        key={k.nama}
                        cx="60" cy="60" r={R} fill="none"
                        stroke={warna[i % warna.length]}
                        strokeWidth="16"
                        strokeDasharray={`${panjang} ${C - panjang}`}
                        strokeDashoffset={-geser}
                        transform="rotate(-90 60 60)"
                      />
                    );
                    geser += panjang;
                    return el;
                  })}
                  <text x="60" y="57" textAnchor="middle" className="fill-galaxy" style={{ fontSize: 9, fontWeight: 700 }}>
                    {perKategori.length}
                  </text>
                  <text x="60" y="68" textAnchor="middle" className="fill-galaxy/50" style={{ fontSize: 6.5 }}>
                    kategori
                  </text>
                </svg>
                <div className="flex-1 min-w-[180px] space-y-1.5">
                  {perKategori.map((k, i) => (
                    <div key={k.nama} className="flex items-center gap-2 text-[11px]">
                      <i className="w-2.5 h-2.5 rounded-sm inline-block shrink-0" style={{ background: warna[i % warna.length] }} />
                      <span className="flex-1 capitalize text-galaxy/70">{k.nama}</span>
                      <span className="text-galaxy/50">{Math.round((k.total / total) * 100)}%</span>
                      <span className="w-24 text-right text-galaxy/80">{rupiah(k.total)}</span>
                    </div>
                  ))}
                  <div className="flex items-center gap-2 pt-1 text-[11px] font-medium text-galaxy border-t border-planetary/10">
                    <span className="flex-1">Total pengeluaran</span>
                    <span>{rupiah(total)}</span>
                  </div>
                </div>
              </div>
            </div>
          );
        })()}
      </section>

      <section className="rounded-2xl bg-paper-surface border border-planetary/10 p-5 space-y-3">
        <h2 className="font-medium text-galaxy">{editingId ? "Edit transaksi" : "Catat transaksi"}</h2>
        <div className="grid grid-cols-2 sm:grid-cols-5 gap-2">
          <select
            value={form.type}
            onChange={(e) => setForm({ ...form, type: e.target.value })}
            className="rounded-xl border border-planetary/20 px-3 py-2 text-sm bg-white"
          >
            <option value="OUT">Pengeluaran</option>
            <option value="IN">Pemasukan</option>
          </select>
          <input
            inputMode="numeric"
            value={form.amount}
            onChange={(e) => setForm({ ...form, amount: e.target.value.replace(/[^\d]/g, "") })}
            placeholder="nominal"
            className="rounded-xl border border-planetary/20 px-3 py-2 text-sm"
          />
          <input
            value={form.description}
            onChange={(e) => setForm({ ...form, description: e.target.value })}
            placeholder="keterangan"
            className="rounded-xl border border-planetary/20 px-3 py-2 text-sm sm:col-span-2"
          />
          <input
            type="date"
            value={form.date}
            onChange={(e) => setForm({ ...form, date: e.target.value })}
            className="rounded-xl border border-planetary/20 px-3 py-2 text-sm"
          />
          <select
            value={form.kategori}
            onChange={(e) => setForm({ ...form, kategori: e.target.value })}
            className="rounded-xl border border-planetary/20 px-3 py-2 text-sm bg-white"
          >
            {["makan", "transport", "belanja", "alat", "tagihan", "pemasukan", "lain-lain"].map((k) => (
              <option key={k} value={k}>{k}</option>
            ))}
          </select>
          <select
            value={form.akun}
            onChange={(e) => setForm({ ...form, akun: e.target.value })}
            className="rounded-xl border border-planetary/20 px-3 py-2 text-sm bg-white"
          >
            {["tunai", "bank", "e-wallet"].map((a) => (
              <option key={a} value={a}>{a}</option>
            ))}
          </select>
          <select
            value={form.projectId}
            onChange={(e) => setForm({ ...form, projectId: e.target.value })}
            className="rounded-xl border border-planetary/20 px-3 py-2 text-sm sm:col-span-2 bg-white"
          >
            <option value="">— tanpa project —</option>
            {projects.map((p) => (
              <option key={p.id} value={p.id}>{p.name}</option>
            ))}
          </select>
        </div>
        <button
          onClick={simpan}
          disabled={isPending || !form.amount}
          className="inline-flex items-center gap-2 rounded-xl bg-planetary text-white px-4 py-2 text-sm disabled:opacity-50"
        >
          {isPending ? <Loader2 size={16} className="animate-spin" /> : editingId ? <Pencil size={16} /> : <Plus size={16} />}
          {editingId ? "Simpan perubahan" : "Simpan"}
        </button>
        {editingId && (
          <button onClick={batalEdit} className="inline-flex items-center gap-1 rounded-xl border border-planetary/20 px-3 py-2 text-sm text-galaxy/60 hover:bg-planetary/5">
            <X size={14} /> Batal
          </button>
        )}
        <div className="flex items-center gap-2">
          <input ref={strukRef} type="file" accept="image/*" className="hidden" onChange={(e) => scanStruk(e.target.files?.[0])} />
          <button
            onClick={() => strukRef.current?.click()}
            disabled={scanSibuk}
            className="inline-flex items-center gap-2 rounded-xl border border-planetary/30 px-4 py-2 text-sm text-galaxy hover:bg-planetary/5 disabled:opacity-50"
          >
            {scanSibuk ? <Loader2 size={16} className="animate-spin" /> : <Camera size={16} />} Scan struk
          </button>
          <span className="text-[11px] text-galaxy/50">foto struk → nominal & keterangan terisi sendiri</span>
        </div>
        {msg && <p className="text-sm text-rose-600">{msg}</p>}
      </section>

      <section className="rounded-2xl bg-paper-surface border border-planetary/10 p-5 space-y-3">
        <h2 className="font-medium text-galaxy flex items-center gap-2"><Target size={16} /> Target tabungan</h2>
        <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
          <input
            value={tForm.name}
            onChange={(e) => setTForm({ ...tForm, name: e.target.value })}
            placeholder="nama target"
            className="rounded-xl border border-planetary/20 px-3 py-2 text-sm sm:col-span-2"
          />
          <input
            inputMode="numeric"
            value={tForm.amount}
            onChange={(e) => setTForm({ ...tForm, amount: e.target.value.replace(/[^\d]/g, "") })}
            placeholder="target (Rp)"
            className="rounded-xl border border-planetary/20 px-3 py-2 text-sm"
          />
          <input
            type="date"
            value={tForm.deadline}
            onChange={(e) => setTForm({ ...tForm, deadline: e.target.value })}
            className="rounded-xl border border-planetary/20 px-3 py-2 text-sm"
          />
        </div>
        <button
          onClick={simpanTarget}
          disabled={isPending || !tForm.name || !tForm.amount}
          className="inline-flex items-center gap-2 rounded-xl border border-planetary/30 text-planetary px-4 py-2 text-sm disabled:opacity-50"
        >
          <Plus size={16} /> Tambah target
        </button>

        <div className="space-y-3 pt-2">
          {targets.map((t) => {
            const persen = t.targetAmount > 0 ? Math.min(100, Math.round((Math.max(saldo, 0) / t.targetAmount) * 100)) : 0;
            return (
              <div key={t.id} className="space-y-1">
                <div className="flex justify-between text-sm">
                  <span className="text-galaxy">{t.name}</span>
                  <span className="text-galaxy/60">
                    {rupiah(Math.max(saldo, 0))} / {rupiah(t.targetAmount)}
                  </span>
                </div>
                <div className="h-2 rounded-full bg-planetary/10 overflow-hidden">
                  <div className="h-full bg-planetary" style={{ width: persen + "%" }} />
                </div>
                <div className="flex justify-between text-[11px] text-galaxy/50">
                  <span>{persen}%{t.deadline ? " · tenggat " + new Date(t.deadline).toLocaleDateString("id-ID") : ""}</span>
                  <button onClick={() => hapusTarget(t.id)} className="hover:text-rose-600">hapus</button>
                </div>
              </div>
            );
          })}
          {targets.length === 0 && <p className="text-sm text-galaxy/50">Belum ada target.</p>}
        </div>
      </section>

      <section className="rounded-2xl bg-paper-surface border border-planetary/10 divide-y divide-planetary/10">
        {loading && <p className="p-5 text-sm text-galaxy/50 flex items-center gap-2"><Loader2 size={14} className="animate-spin" /> memuat…</p>}
        {!loading && rows.length === 0 && <p className="p-5 text-sm text-galaxy/50">Belum ada transaksi.</p>}
        {rows.map((r) => (
          <div key={r.id} className="flex items-center gap-3 p-4">
            <span className={`text-xs px-2 py-1 rounded-lg ${r.type === "IN" ? "bg-emerald-100 text-emerald-700" : "bg-rose-100 text-rose-700"}`}>
              {r.type === "IN" ? "masuk" : "keluar"}
            </span>
            <div className="flex-1 min-w-0">
              <p className="text-sm text-galaxy truncate">{r.description || "(tanpa keterangan)"}</p>
              <p className="text-[11px] text-galaxy/50">
                {new Date(r.date).toLocaleDateString("id-ID")}
                {r.kategori ? " · " + r.kategori : ""}
                {r.akun ? " · " + r.akun : ""}
                {r.user?.name ? " · oleh " + r.user.name : ""}
              </p>
            </div>
            <span className={`text-sm font-medium ${r.type === "IN" ? "text-emerald-600" : "text-rose-600"}`}>
              {r.type === "IN" ? "+" : "-"}{rupiah(r.amount)}
            </span>
            <button onClick={() => mulaiEdit(r)} title="Edit transaksi" className="text-galaxy/40 hover:text-planetary"><Pencil size={15} /></button>
            <button onClick={() => hapus(r.id)} title="Hapus" className="text-galaxy/40 hover:text-rose-600"><Trash2 size={16} /></button>
          </div>
        ))}
      </section>
    </div>
  );
}
