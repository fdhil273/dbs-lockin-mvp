"use client";

import { useState, useEffect, useTransition, useRef } from "react";
import { StickyNote, Plus, Search, Loader2, Trash2, Edit, X, Folder, ImagePlus } from "lucide-react";
import { getNotes, createNote, deleteNote, editNote } from "@/app/actions/note";
import { getProjects } from "@/app/actions/project"; // Untuk mengambil daftar project di Dropdown
import Toast from "@/components/Toast";

// Isi catatan bisa memuat gambar ![ket](url) dan markdown ringan:
// ## judul, - poin, **tebal**, `kode`, --- garis.
function inline(teks: string, kunci: string) {
  const bagian = teks.split(/(\*\*[^*]+\*\*|`[^`]+`)/g);
  return bagian.map((b, i) => {
    if (b.startsWith("**") && b.endsWith("**")) {
      return <strong key={kunci + i} className="font-extrabold text-amber-900">{b.slice(2, -2)}</strong>;
    }
    if (b.startsWith("`") && b.endsWith("`")) {
      return <code key={kunci + i} className="px-1 py-0.5 rounded bg-amber-100 text-[0.9em]">{b.slice(1, -1)}</code>;
    }
    return <span key={kunci + i}>{b}</span>;
  });
}

function renderIsi(isi: string) {
  const baris = isi.split(/\r?\n/);
  const keluar: React.ReactNode[] = [];

  baris.forEach((b, i) => {
    const g = b.trim().match(/^!\[[^\]]*\]\(([^)]+)\)$/);
    if (g) {
      const src = g[1];
      if (src.startsWith("data:image") || src.startsWith("/api/file/") || src.startsWith("http")) {
        // eslint-disable-next-line @next/next/no-img-element
        keluar.push(<img key={i} src={src} alt="gambar catatan" className="rounded-xl border border-amber-200 max-h-72 my-2" />);
        return;
      }
    }
    if (/^---+$/.test(b.trim())) { keluar.push(<hr key={i} className="my-3 border-amber-200/70" />); return; }
    if (b.startsWith("### ")) { keluar.push(<h4 key={i} className="font-extrabold text-amber-900 mt-3 mb-1 text-sm">{inline(b.slice(4), "h4" + i)}</h4>); return; }
    if (b.startsWith("## ")) { keluar.push(<h3 key={i} className="font-extrabold text-amber-900 mt-4 mb-1.5 text-base">{inline(b.slice(3), "h3" + i)}</h3>); return; }
    if (b.startsWith("# ")) { keluar.push(<h2 key={i} className="font-extrabold text-amber-900 mt-4 mb-2 text-lg">{inline(b.slice(2), "h2" + i)}</h2>); return; }
    if (/^[-*] /.test(b)) {
      keluar.push(
        <div key={i} className="flex gap-2 text-sm leading-relaxed">
          <span className="text-amber-500">•</span>
          <span>{inline(b.slice(2), "li" + i)}</span>
        </div>
      );
      return;
    }
    if (!b.trim()) { keluar.push(<div key={i} className="h-1.5" />); return; }
    keluar.push(<p key={i} className="text-sm leading-relaxed whitespace-pre-wrap">{inline(b, "p" + i)}</p>);
  });

  return keluar;
}

export default function NotesPage() {
  const [notes, setNotes] = useState<any[]>([]);
  const [projects, setProjects] = useState<any[]>([]);
  const [isPending, startTransition] = useTransition();
  const [isLoadingFetch, setIsLoadingFetch] = useState(true);
  const [searchTerm, setSearchTerm] = useState("");

  // STATE MODAL
  const [isModalOpen, setIsModalOpen] = useState(false);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [formData, setFormData] = useState({ title: "", content: "", projectId: "" });
  const [unggahGambar, setUnggahGambar] = useState(false);
  const [toast, setToast] = useState<{ ok: boolean; msg: string } | null>(null);
  const gambarRef = useRef<HTMLInputElement | null>(null);

  const sisipGambar = async (file?: File | null) => {
    if (!file) return;
    setUnggahGambar(true);
    const bmp = await createImageBitmap(file);
    const maks = 900;
    const skala = Math.min(1, maks / Math.max(bmp.width, bmp.height));
    const c = document.createElement("canvas");
    c.width = Math.round(bmp.width * skala);
    c.height = Math.round(bmp.height * skala);
    c.getContext("2d")!.drawImage(bmp, 0, 0, c.width, c.height);
    const blob = await new Promise<Blob | null>((ok) => c.toBlob(ok, "image/jpeg", 0.85));
    if (!blob) { setUnggahGambar(false); return; }
    // Simpan sebagai file di server: isi catatan jadi tautan pendek, bukan teks panjang.
    const r = await fetch("/api/notes/img", { method: "POST", headers: { "Content-Type": "image/jpeg" }, body: blob });
    const j = await r.json().catch(() => ({}));
    if (!r.ok || !j.url) { setToast({ ok: false, msg: j.error || "Gagal mengunggah gambar." }); setUnggahGambar(false); return; }
    setFormData((f) => ({ ...f, content: (f.content ? f.content + "\n" : "") + "![gambar](" + j.url + ")" }));
    setUnggahGambar(false);
  };

  const fetchData = async () => {
    setIsLoadingFetch(true);
    const [notesData, projectsData] = await Promise.all([
      getNotes(),
      getProjects()
    ]);
    setNotes(notesData);
    setProjects(projectsData);
    setIsLoadingFetch(false);
  };

  useEffect(() => {
    fetchData();
  }, []);

  const filteredNotes = notes.filter(n => 
    n.title.toLowerCase().includes(searchTerm.toLowerCase()) || 
    n.content.toLowerCase().includes(searchTerm.toLowerCase())
  );

  const openModal = (note: any = null) => {
    if (note) {
      setEditingId(note.id);
      setFormData({ 
        title: note.title, 
        content: note.content,
        projectId: note.projectId || "" 
      });
    } else {
      setEditingId(null);
      setFormData({ title: "", content: "", projectId: "" });
    }
    setIsModalOpen(true);
  };

  const handleSaveNote = (e: React.FormEvent) => {
    e.preventDefault();
    if (!formData.title.trim()) return;

    startTransition(async () => {
      if (editingId) {
        await editNote(editingId, formData.title, formData.content, formData.projectId);
      } else {
        await createNote(formData.title, formData.content, formData.projectId);
      }
      await fetchData();
      setIsModalOpen(false);
      setToast({ ok: true, msg: editingId ? "Catatan diperbarui." : "Catatan tersimpan." });
    });
  };

  const handleDelete = (id: string) => {
    if(confirm("Yakin ingin menghapus catatan ini?")) {
      startTransition(async () => {
        await deleteNote(id);
        await fetchData();
      });
    }
  };

  return (
    <div className="p-8 h-full max-w-7xl mx-auto flex flex-col relative overflow-y-auto">
      
      {/* HEADER */}
      <div className="flex flex-col md:flex-row justify-between items-start md:items-center mb-8 gap-4 shrink-0">
        <div>
          <h1 className="text-3xl font-extrabold text-galaxy mb-1">Catatan</h1>
          <p className="text-galaxy/60 text-sm">Simpan ide, rangkuman AI, dan detail penting proyekmu di sini.</p>
        </div>
        <div className="flex gap-3 w-full md:w-auto">
          <div className="relative w-full md:w-64">
            <Search className="absolute left-3 top-1/2 -translate-y-1/2 w-4 h-4 text-galaxy/40" />
            <input 
              type="text" value={searchTerm} onChange={(e) => setSearchTerm(e.target.value)} 
              placeholder="Cari catatan..." 
              className="w-full bg-white border border-venus/50 rounded-xl pl-10 pr-4 py-2.5 text-sm text-galaxy focus:outline-none focus:border-amber-400 shadow-sm" 
            />
          </div>
          <button onClick={() => openModal()} className="bg-amber-500 text-white px-5 py-2.5 rounded-xl font-bold text-sm hover:bg-amber-600 transition-colors flex items-center shadow-md whitespace-nowrap">
            <Plus className="w-4 h-4 mr-2" /> Note Baru
          </button>
        </div>
      </div>

      {/* GRID CATATAN */}
      {isLoadingFetch ? (
        <div className="flex-1 flex items-center justify-center"><Loader2 className="w-8 h-8 text-amber-500 animate-spin" /></div>
      ) : (
        <>
          {filteredNotes.length === 0 ? (
            <div className="flex-1 flex flex-col items-center justify-center text-center mt-20">
              <div className="w-24 h-24 bg-amber-50 rounded-full flex items-center justify-center mb-6 shadow-sm border border-amber-100">
                <StickyNote className="w-10 h-10 text-amber-300" />
              </div>
              <h2 className="text-xl font-extrabold text-galaxy mb-2">Belum ada Catatan</h2>
              <p className="text-galaxy/50 text-sm mb-6 max-w-sm">Ide brilian sering kali hilang jika tidak dicatat. Mulai buat catatan pertamamu sekarang.</p>
              <button onClick={() => openModal()} className="bg-amber-500 text-white px-6 py-3 rounded-xl font-bold text-sm hover:bg-amber-600 transition-colors flex items-center shadow-md">
                <Plus className="w-4 h-4 mr-2" /> Buat Catatan
              </button>
            </div>
          ) : (
            <div className="columns-1 md:columns-2 lg:columns-3 xl:columns-4 gap-6 space-y-6 pb-10">
              {/* Desain Layout Masonry (Pinterest style) untuk Notes yang panjangnya beda-beda */}
              {filteredNotes.map(note => (
                <div key={note.id} className={`break-inside-avoid bg-[#FFFDF7] rounded-3xl p-6 shadow-sm border border-amber-200/60 relative group hover:shadow-md transition-all ${isPending ? "opacity-50" : ""}`}>
                  
                  {/* TOMBOL AKSI HOVER */}
                  <div className="absolute top-4 right-4 flex items-center gap-2 opacity-0 group-hover:opacity-100 transition-opacity bg-[#FFFDF7]/80 backdrop-blur-sm p-1 rounded-lg">
                    <button onClick={() => openModal(note)} className="p-1.5 text-amber-900/40 hover:text-planetary hover:bg-planetary/10 rounded-md transition-colors"><Edit className="w-4 h-4" /></button>
                    <button onClick={() => handleDelete(note.id)} className="p-1.5 text-amber-900/40 hover:text-red-500 hover:bg-red-50 rounded-md transition-colors"><Trash2 className="w-4 h-4" /></button>
                  </div>

                  {note.project && (
                    <span className="inline-flex items-center gap-1 text-[10px] font-bold text-planetary bg-sky-50 px-2 py-1 rounded-md mb-3">
                      <Folder className="w-3 h-3" /> {note.project.name}
                    </span>
                  )}

                  <h3 className="font-extrabold text-amber-950 text-[15px] leading-snug mb-2 pr-14 line-clamp-2">{note.title}</h3>
                  <div className="text-[13px] text-amber-900/75 leading-relaxed mb-4 max-h-40 overflow-hidden relative">
                    {renderIsi(note.content || "")}
                    <span className="absolute bottom-0 left-0 right-0 h-8 bg-gradient-to-t from-[#FFFDF7] to-transparent" />
                  </div>
                  
                  {/* FOOTER KARTU (Tanggal & Project) */}
                  <div className="flex items-center justify-between mt-auto pt-4 border-t border-amber-100/50">
                    <span className="text-[10px] font-bold text-amber-900/40">
                      {note.user?.name ? note.user.name + " · " : ""}
                      {new Date(note.createdAt).toLocaleDateString('id-ID', { day: 'numeric', month: 'short' })}
                    </span>
                    <button onClick={() => openModal(note)} className="text-[10px] font-bold text-planetary hover:underline">buka</button>
                  </div>
                </div>
              ))}
            </div>
          )}
        </>
      )}

      {/* MODAL FORM NOTE (Diperbarui dengan Opsi Project) */}
      {isModalOpen && (
        <div className="fixed inset-0 bg-galaxy/50 backdrop-blur-sm flex items-center justify-center z-[100] p-4">
          <div className="bg-white w-full max-w-lg rounded-3xl shadow-2xl overflow-hidden relative pt-10 pb-6 px-8">
            <button onClick={() => setIsModalOpen(false)} className="absolute top-5 right-5 text-galaxy/40 hover:text-red-500 transition-colors">
              <X className="w-5 h-5" />
            </button>
            <h3 className="font-extrabold text-galaxy text-lg text-center mb-6">{editingId ? "Edit Catatan" : "Buat Catatan Baru"}</h3>
            
            <form onSubmit={handleSaveNote} className="space-y-4">
              <div>
                <label className="block text-xs font-bold text-galaxy/70 mb-1.5">Judul Catatan</label>
                <input 
                  type="text" autoFocus required 
                  value={formData.title} onChange={(e) => setFormData({...formData, title: e.target.value})} 
                  placeholder="Contoh: Rangkuman Meeting UX"
                  className="w-full bg-amber-50/30 border border-amber-200/60 rounded-xl px-4 py-3 text-sm focus:ring-2 focus:ring-amber-400/50 focus:outline-none font-medium text-amber-950" 
                />
              </div>

              <div>
                <div className="flex items-center justify-between mb-1.5">
                  <label className="block text-xs font-bold text-galaxy/70">Isi Catatan</label>
                  <input
                    ref={gambarRef}
                    type="file"
                    accept="image/*"
                    className="hidden"
                    onChange={(e) => sisipGambar(e.target.files?.[0])}
                  />
                  <button
                    type="button"
                    onClick={() => gambarRef.current?.click()}
                    className="inline-flex items-center gap-1 text-[11px] font-bold text-planetary hover:underline"
                  >
                    {unggahGambar ? <Loader2 className="w-3 h-3 animate-spin" /> : <ImagePlus className="w-3 h-3" />}
                    Sisipkan gambar
                  </button>
                </div>
                <textarea 
                  required rows={6}
                  value={formData.content} onChange={(e) => setFormData({...formData, content: e.target.value})} 
                  placeholder="Tulis ide atau detail rapat di sini..."
                  className="w-full bg-amber-50/30 border border-amber-200/60 rounded-xl px-4 py-3 text-sm focus:ring-2 focus:ring-amber-400/50 focus:outline-none text-amber-900 resize-none custom-scrollbar" 
                />
                {/* Pratinjau gambar: supaya orang awam tidak mengira tautannya teks error */}
                {(() => {
                  const srcs = [...formData.content.matchAll(/!\[[^\]]*\]\((\/api\/file\/[^)]+|data:image[^)]*)\)/g)].map((m) => m[1]);
                  if (!srcs.length) return null;
                  return (
                    <div className="mt-2 flex flex-wrap gap-2">
                      {srcs.map((s, i) => (
                        // eslint-disable-next-line @next/next/no-img-element
                        <img key={i} src={s} alt="pratinjau gambar" className="h-20 w-auto rounded-lg border border-amber-200 object-cover" />
                      ))}
                    </div>
                  );
                })()}
                <p className="text-[10px] text-amber-900/40 mt-1">Gambar disimpan sebagai file; di isi catatan hanya muncul tautan pendek.</p>
              </div>

              <div>
                <label className="block text-xs font-bold text-galaxy/70 mb-1.5">Hubungkan ke Project (Opsional)</label>
                <select 
                  value={formData.projectId} onChange={(e) => setFormData({...formData, projectId: e.target.value})} 
                  className="w-full bg-white border border-venus/50 rounded-xl px-4 py-3 text-sm focus:ring-2 focus:ring-planetary/50 focus:outline-none appearance-none font-medium text-galaxy"
                >
                  <option value="">-- Berdiri Sendiri --</option>
                  {projects.map((proj) => (
                    <option key={proj.id} value={proj.id}>{proj.name}</option>
                  ))}
                </select>
              </div>

              <div className="pt-4">
                <button type="submit" disabled={isPending} className="w-full bg-amber-500 text-white py-3.5 rounded-xl font-bold text-sm hover:bg-amber-600 transition-colors shadow-md flex items-center justify-center">
                  {isPending ? <Loader2 className="w-5 h-5 mr-2 animate-spin" /> : null}
                  {editingId ? "Simpan Perubahan" : "Simpan Catatan"}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      <Toast state={toast} onClose={() => setToast(null)} />
    </div>
  );
}