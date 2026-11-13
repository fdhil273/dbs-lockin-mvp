"use client";

import { useEffect, useState, useTransition } from "react";
import { Wallet, ArrowDownLeft, ArrowUpRight, Target, Trash2, Plus, Loader2 } from "lucide-react";
import {
  getFinances,
  getFinanceProjects,
  getFinanceTargets,
  addFinance,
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

  const [form, setForm] = useState({ type: "OUT", amount: "", description: "", date: "", projectId: "" });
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

  const simpan = () => {
    setMsg("");
    startTransition(async () => {
      const r = await addFinance(form.type, Number(form.amount), form.description, form.date, form.projectId);
      if (r?.error) return setMsg(r.error);
      setForm({ type: "OUT", amount: "", description: "", date: "", projectId: "" });
      await load();
    });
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

      <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
        <div className="rounded-2xl bg-paper-surface border border-planetary/10 p-5">
          <p className="text-xs text-galaxy/60 flex items-center gap-1"><ArrowDownLeft size={14} /> Masuk</p>
          <p className="text-xl font-semibold text-emerald-600 mt-1">{rupiah(masuk)}</p>
        </div>
        <div className="rounded-2xl bg-paper-surface border border-planetary/10 p-5">
          <p className="text-xs text-galaxy/60 flex items-center gap-1"><ArrowUpRight size={14} /> Keluar</p>
          <p className="text-xl font-semibold text-rose-600 mt-1">{rupiah(keluar)}</p>
        </div>
        <div className="rounded-2xl bg-planetary text-white p-5">
          <p className="text-xs opacity-70">Saldo</p>
          <p className="text-xl font-semibold mt-1">{rupiah(saldo)}</p>
        </div>
      </div>

      <section className="rounded-2xl bg-paper-surface border border-planetary/10 p-5 space-y-3">
        <h2 className="font-medium text-galaxy">Catat transaksi</h2>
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
          {isPending ? <Loader2 size={16} className="animate-spin" /> : <Plus size={16} />} Simpan
        </button>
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
              <p className="text-[11px] text-galaxy/50">{new Date(r.date).toLocaleDateString("id-ID")}</p>
            </div>
            <span className={`text-sm font-medium ${r.type === "IN" ? "text-emerald-600" : "text-rose-600"}`}>
              {r.type === "IN" ? "+" : "-"}{rupiah(r.amount)}
            </span>
            <button onClick={() => hapus(r.id)} className="text-galaxy/40 hover:text-rose-600"><Trash2 size={16} /></button>
          </div>
        ))}
      </section>
    </div>
  );
}
