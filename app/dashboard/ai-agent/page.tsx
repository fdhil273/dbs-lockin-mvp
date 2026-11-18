"use client";

import { useState, useEffect, useRef } from "react";
import Image from "next/image";
import { 
  Mic, MonitorUp, History, Send, Plus, Paperclip, Headphones, 
  MessageSquare, StopCircle, PanelLeftClose, 
  PanelLeftOpen, User, RotateCw, Edit3, CalendarDays, 
  Folder, CheckCircle2, Loader2, Search, Pencil, Trash2, Check, X
} from "lucide-react";

import { getSidebarSessions, getSessionChats, saveTriageResult, renameSession, deleteSession } from "@/app/actions/ai";
import { createNote } from "@/app/actions/note";
import Toast from "@/components/Toast";
import { getProjects } from "@/app/actions/task";

export default function AIAgentWorkspace() {
  const [isSidebarOpen, setIsSidebarOpen] = useState(true);
  const [sessions, setSessions] = useState<any[]>([]);
  const [activeSessionId, setActiveSessionId] = useState<string | null>(null);
  const [sessionChats, setSessionChats] = useState<any[]>([]); 
  const [searchQuery, setSearchQuery] = useState("");
  
  const [editingSessionId, setEditingSessionId] = useState<string | null>(null);
  const [editTitleValue, setEditTitleValue] = useState("");

  const [inputText, setInputText] = useState("");
  const [isRecording, setIsRecording] = useState(false);
  const [recordMode, setRecordMode] = useState<"mic" | "screen" | "online" | null>(null);
  const [liveTranscript, setLiveTranscript] = useState("");
  
  const [projects, setProjects] = useState<any[]>([]);
  const [isProcessing, setIsProcessing] = useState(false);
  
  const socketRef = useRef<WebSocket | null>(null);
  const mediaRecorderRef = useRef<MediaRecorder | null>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const potonganRef = useRef<Blob[]>([]);
  const berkasRef = useRef<HTMLInputElement | null>(null);
  const [toast, setToast] = useState<{ ok: boolean; msg: string } | null>(null);
  const [menuAkses, setMenuAkses] = useState(false);
  const messagesEndRef = useRef<HTMLDivElement>(null);

  const fetchSidebar = async () => {
    const history = await getSidebarSessions();
    setSessions(history);
  };

  useEffect(() => {
    fetchSidebar();
    getProjects().then(p => { if (p) setProjects(p); });
  }, []);

  useEffect(() => {
    if (activeSessionId) {
      if (activeSessionId === "loading") return;
      getSessionChats(activeSessionId).then(chats => {
        setSessionChats(chats);
        setTimeout(() => messagesEndRef.current?.scrollIntoView({ behavior: "smooth" }), 100);
      });
    } else {
      setSessionChats([]);
    }
  }, [activeSessionId]);

  const handleRename = async (id: string) => {
    if (editTitleValue.trim() === "") {
        setEditingSessionId(null);
        return;
    }
    setSessions(prev => prev.map(s => s.id === id ? { ...s, title: editTitleValue } : s));
    setEditingSessionId(null);
    await renameSession(id, editTitleValue);
  };

  const handleDelete = async (id: string, e: React.MouseEvent) => {
    e.stopPropagation();
    if (confirm("Hapus obrolan ini?")) {
      setSessions(prev => prev.filter(s => s.id !== id));
      if (activeSessionId === id) setActiveSessionId(null);
      await deleteSession(id);
    }
  };

  const filteredSessions = sessions.filter(s => s.title.toLowerCase().includes(searchQuery.toLowerCase()));

  const processMessage = async (textToSend: string) => {
    if (!textToSend.trim() || isProcessing) return;
    
    // Matikan rekaman jika sedang aktif
    if (isRecording) handleStopRecording();

    setIsProcessing(true);
    setInputText("");
    
    const tempUserChat = { id: Date.now().toString(), prompt: textToSend, triageData: null };
    setSessionChats(prev => [...prev, tempUserChat]);
    setTimeout(() => messagesEndRef.current?.scrollIntoView({ behavior: "smooth" }), 100);

    try {
      const res = await fetch('/api/triage', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ transcript: textToSend, sessionId: activeSessionId })
      });
      
      if (!res.ok) throw new Error("Gagal mengambil respon");
      
      const data = await res.json();
      
      if (data.sessionId && data.sessionId !== activeSessionId) {
        setActiveSessionId(data.sessionId);
        await fetchSidebar(); 
      } else {
        setSessionChats(prev => [...prev, { id: Date.now().toString(), prompt: null, triageData: data }]);
      }
    } catch (error) {
      alert("Koneksi terputus. Silakan coba lagi.");
      setSessionChats(prev => prev.filter(c => c.id !== tempUserChat.id));
    } finally {
      setIsProcessing(false);
      setTimeout(() => messagesEndRef.current?.scrollIntoView({ behavior: "smooth" }), 100);
    }
  };

  // Berkas dilampirkan sebagai konteks: teks dibaca langsung, gambar lewat model vision.
  const unggahBerkas = async (file?: File | null) => {
    if (!file) return;
    if (file.size > 8 * 1024 * 1024) { setToast({ ok: false, msg: "Berkas lebih dari 8 MB." }); return; }
    setToast({ ok: true, msg: "Membaca " + file.name + "…" });
    try {
      const r = await fetch("/api/ai/berkas", {
        method: "POST",
        headers: { "Content-Type": file.type || "application/octet-stream", "x-nama-berkas": encodeURIComponent(file.name) },
        body: file,
      });
      const j = await r.json();
      if (!r.ok) { setToast({ ok: false, msg: j.error || "Berkas gagal dibaca." }); return; }
      setInputText((prev) => (prev ? prev + "\n\n" : "") + "[[isi " + file.name + "]]\n" + String(j.teks).slice(0, 9000));
      setToast({ ok: true, msg: "Isi " + file.name + " dilampirkan. Tulis pertanyaan lalu kirim." });
    } catch (e: any) {
      setToast({ ok: false, msg: "Gagal membaca berkas: " + String(e?.message || e) });
    }
  };

  // Rekam per potongan 6 detik -> transkrip muncul sambil bicara.
  const segRef = useRef({ stop: false });

  const rekamSegmen = (stream: MediaStream) => {
    const mime = MediaRecorder.isTypeSupported("audio/webm") ? "audio/webm" : "";
    const rec = new MediaRecorder(stream, mime ? { mimeType: mime } : undefined);
    const bagian: Blob[] = [];
    rec.addEventListener("dataavailable", (e) => { if (e.data.size) bagian.push(e.data); });
    rec.addEventListener("stop", async () => {
      const blob = new Blob(bagian, { type: "audio/webm" });
      if (blob.size > 3000) {
        try {
          const r = await fetch("/api/stt", { method: "POST", headers: { "Content-Type": "audio/webm" }, body: blob });
          const j = await r.json();
          if (r.ok && j.transcript) { setInputText((prev) => (prev ? prev + " " : "") + j.transcript); setLiveTranscript("mendengarkan…"); }
        } catch {}
      }
      if (!segRef.current.stop) rekamSegmen(stream);
    });
    rec.start();
    mediaRecorderRef.current = rec;
    setTimeout(() => { try { if (rec.state === "recording") rec.stop(); } catch {} }, 6000);
  };

  const handleStartRecording = async (mode: "mic" | "screen" | "online") => {
    try {
      let stream: MediaStream;
      if (mode === "mic") {
        stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      } else if (mode === "screen") {
        stream = await navigator.mediaDevices.getDisplayMedia({ video: true, audio: true });
        stream.getVideoTracks().forEach((v) => v.stop());
      } else {
        // online: suara kita (mic) + suara peserta (sistem) digabung jadi satu rekaman
        const mic = await navigator.mediaDevices.getUserMedia({ audio: true });
        const layar = await navigator.mediaDevices.getDisplayMedia({ video: true, audio: true });
        layar.getVideoTracks().forEach((v) => v.stop());
        const ctx = new AudioContext();
        const gabung = ctx.createMediaStreamDestination();
        if (mic.getAudioTracks().length) ctx.createMediaStreamSource(mic).connect(gabung);
        if (layar.getAudioTracks().length) ctx.createMediaStreamSource(layar).connect(gabung);
        if (!gabung.stream.getAudioTracks().length) {
          setToast({ ok: false, msg: "Tidak ada suara yang tertangkap. Izinkan mikrofon dan centang Share audio." });
          return;
        }
        stream = gabung.stream;
      }

      streamRef.current = stream;
      setRecordMode(mode);
      setIsRecording(true);
      setLiveTranscript("mendengarkan…");
      segRef.current.stop = false;
      rekamSegmen(stream);
    } catch (error: any) {
      setToast({ ok: false, msg: "Akses rekaman dibatalkan: " + String(error?.name || error) });
    }
  };

  const simpanTranskrip = async () => {
    const isi = (liveTranscript || inputText).trim();
    if (!isi) return alert("Belum ada transkrip.");
    try {
      // Satu jalur dengan pill: ringkasan AI + transkrip utuh masuk Notes.
      const r = await fetch("/api/meeting", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ transcript: isi }),
      });
      const j = await r.json();
      if (!r.ok) throw new Error(j?.error || "gagal");
      alert("Tersimpan di Notes: " + j.title + "\n\n" + (j.summary || "").slice(0, 400));
    } catch (e) {
      await createNote(
        "Transkrip rapat " + new Date().toLocaleDateString("id-ID", { day: "numeric", month: "long" }),
        isi,
        "",
      );
      alert("Ringkasan AI gagal, transkrip tetap disimpan ke Notes.");
    }
  };

  const handleStopRecording = () => {
    segRef.current.stop = true;
    if (mediaRecorderRef.current && mediaRecorderRef.current.state !== "inactive") mediaRecorderRef.current.stop();
    if (streamRef.current) streamRef.current.getTracks().forEach((track) => track.stop());
    setIsRecording(false);
    setRecordMode(null);
    setLiveTranscript("");
    setToast({ ok: true, msg: "Rekaman selesai. Transkrip ada di kotak pesan." });
  };

  const TriageCard = ({ data }: { data: any }) => {
    // Kalau AI membuat project baru, langsung pilih itu.
    const [selectedProject, setSelectedProject] = useState(data?.project?.id || "");
    const [isSaving, setIsSaving] = useState(false);
    const [isSaved, setIsSaved] = useState(false);

    const handleApprove = async () => {
      setIsSaving(true);
      try {
        // Tugas & jadwal disimpan; catatan rapat dibuat lewat tombol rapat di pill.
        await saveTriageResult(data, selectedProject, { simpanCatatan: false, judulCatatan: "" });
        setIsSaved(true);
        setToast({ ok: true, msg: "Tugas & jadwal tersimpan." });
      } catch (error) {
        setToast({ ok: false, msg: "Gagal menyimpan ke database." });
      } finally {
        setIsSaving(false);
      }
    };

    if (!data) return null;

    return (
      <div className="relative bg-white border border-gray-200 p-5 rounded-2xl rounded-tl-none shadow-sm space-y-4 w-full">
        {isSaved && (<div className="absolute top-4 right-4 bg-emerald-100 text-emerald-700 px-3 py-1 text-xs font-bold rounded-full flex items-center gap-1"><CheckCircle2 className="w-3 h-3" /> Tersimpan</div>)}
        <div className="bg-blue-50/50 p-4 rounded-xl border border-blue-100"><p className="text-gray-800 leading-relaxed">{data.message || data.summary}</p></div>
        {data.events?.length > 0 && (
          <div>
            <h4 className="font-bold text-gray-800 mb-2 flex items-center gap-2"><CalendarDays className="w-4 h-4 text-indigo-500"/> Jadwal</h4>
            <div className="space-y-2">{data.events.map((e: any, i: number) => <div key={i} className="bg-indigo-50/50 border border-indigo-100 p-3 rounded-lg text-sm text-indigo-900">📅 {e.title}</div>)}</div>
          </div>
        )}
        {data.tasks?.length > 0 && (
          <div>
            <h4 className="font-bold text-gray-800 mb-2 flex items-center gap-2"><MessageSquare className="w-4 h-4 text-blue-500"/> Tugas</h4>
            <div className="space-y-2">
              {data.tasks.map((t: any, i: number) => (
                <div key={i} className="flex items-center justify-between bg-gray-50 border border-gray-100 p-3 rounded-lg">
                  <div><p className="text-sm font-medium text-gray-800">{t.title}</p>{t.assignee && <p className="text-xs text-gray-500">Ditugaskan: {t.assignee}</p>}</div>
                  <span className={`px-2 py-1 text-xs font-bold rounded-md ${t.quadrant === 'Q1' ? 'bg-red-100 text-red-700' : 'bg-gray-200 text-gray-700'}`}>{t.quadrant}</span>
                </div>
              ))}
            </div>
          </div>
        )}
        {(data.tasks?.length > 0 || data.events?.length > 0) && !isSaved && (
          <div className="mt-4 pt-4 border-t border-gray-100 flex gap-3">
            <div className="flex-1">
              <select value={selectedProject} onChange={(e) => setSelectedProject(e.target.value)} className="w-full bg-gray-50 border border-gray-200 rounded-lg px-3 py-2 text-xs text-gray-700 outline-none">
                <option value="">-- Tanpa Project --</option>
                {projects.map(p => <option key={p.id} value={p.id}>{p.name}</option>)}
              </select>
            </div>
            <button onClick={handleApprove} disabled={isSaving} className="bg-gray-900 text-white px-4 py-2 rounded-lg font-bold text-xs hover:bg-blue-600 flex items-center shadow-sm">
              {isSaving ? <Loader2 className="w-4 h-4 animate-spin mr-2" /> : <CheckCircle2 className="w-4 h-4 mr-2" />} Simpan Tugas
            </button>

          </div>
        )}
      </div>
    );
  };

  return (
    <div className="flex h-[calc(100vh-2rem)] bg-white text-gray-800 rounded-2xl overflow-hidden shadow-sm border border-gray-200">
      {/* SIDEBAR AREA */}
      <div className={`bg-gray-50 border-r border-gray-200 flex flex-col transition-all duration-300 ease-in-out ${isSidebarOpen ? "w-72" : "w-0 border-r-0 overflow-hidden"}`}>
        <div className="p-4 border-b border-gray-200 flex justify-between items-center w-72 shrink-0">
          <h2 className="font-bold text-gray-700">LockIn AI</h2>
          <button onClick={() => setActiveSessionId(null)} className="p-2 bg-blue-50 text-blue-600 rounded-lg hover:bg-blue-100" title="Percakapan Baru"><Plus className="w-4 h-4" /></button>
        </div>
        
        <div className="p-3 w-72 shrink-0">
          <div className="relative">
            <Search className="w-4 h-4 absolute left-3 top-2.5 text-gray-400" />
            <input type="text" placeholder="Cari percakapan..." value={searchQuery} onChange={(e) => setSearchQuery(e.target.value)} className="w-full bg-white border border-gray-200 rounded-lg pl-9 pr-3 py-2 text-xs focus:outline-none focus:border-blue-400" />
          </div>
        </div>

        <div className="flex-1 overflow-y-auto px-3 pb-3 space-y-1 w-72 shrink-0 custom-scrollbar">
          {filteredSessions.map((item) => (
            <div key={item.id} onClick={() => { if (editingSessionId !== item.id) setActiveSessionId(item.id); }} className={`group relative w-full text-left p-3 rounded-xl transition-all flex items-center justify-between cursor-pointer ${activeSessionId === item.id ? "bg-blue-50 border-blue-200 border text-blue-700" : "hover:bg-gray-100 border border-transparent text-gray-600"}`}>
              <div className="flex items-center gap-3 overflow-hidden flex-1">
                <MessageSquare className={`w-4 h-4 shrink-0 ${activeSessionId === item.id ? "text-blue-500" : "text-gray-400"}`} />
                {editingSessionId === item.id ? (
                  <input autoFocus type="text" value={editTitleValue} onChange={(e) => setEditTitleValue(e.target.value)} onKeyDown={(e) => { if (e.key === 'Enter') handleRename(item.id); }} className="w-full bg-white border border-blue-300 rounded px-2 py-0.5 text-sm outline-none" />
                ) : (
                  <p className="text-sm font-semibold truncate pr-2">{item.title}</p>
                )}
              </div>
              {editingSessionId === item.id ? (
                <div className="flex gap-1 shrink-0">
                  <button onClick={(e) => { e.stopPropagation(); handleRename(item.id); }} className="text-green-600 hover:bg-green-100 p-1 rounded"><Check className="w-3.5 h-3.5"/></button>
                  <button onClick={(e) => { e.stopPropagation(); setEditingSessionId(null); }} className="text-gray-400 hover:bg-gray-200 p-1 rounded"><X className="w-3.5 h-3.5"/></button>
                </div>
              ) : (
                <div className="hidden group-hover:flex items-center gap-1 shrink-0 bg-gradient-to-l from-gray-100 via-gray-100 pl-2">
                  <button onClick={(e) => { e.stopPropagation(); setEditingSessionId(item.id); setEditTitleValue(item.title); }} className="text-gray-400 hover:text-blue-600 p-1" title="Ganti Nama"><Pencil className="w-3.5 h-3.5"/></button>
                  <button onClick={(e) => handleDelete(item.id, e)} className="text-gray-400 hover:text-red-600 p-1" title="Hapus Obrolan"><Trash2 className="w-3.5 h-3.5"/></button>
                </div>
              )}
            </div>
          ))}
        </div>
      </div>

      <div className="flex-1 flex flex-col relative bg-white min-w-0 pb-32">
        <div className="absolute top-4 left-4 z-10"><button onClick={() => setIsSidebarOpen(!isSidebarOpen)} className="p-2 bg-white border border-gray-200 text-gray-500 rounded-lg hover:bg-gray-50 shadow-sm">{isSidebarOpen ? <PanelLeftClose className="w-5 h-5" /> : <PanelLeftOpen className="w-5 h-5" />}</button></div>

        {/* MAIN CHAT AREA */}
        <div className="flex-1 overflow-y-auto p-6 md:p-10 flex flex-col gap-8 custom-scrollbar">
          {sessionChats.length === 0 && !activeSessionId ? (
            <div className="h-full flex flex-col items-center justify-center text-center transform -translate-y-10">
              <Image src="/logo_Lockin.png" alt="LockIn" width={64} height={64} className="mb-6 opacity-80" />
              <h1 className="text-4xl font-semibold bg-clip-text text-transparent bg-gradient-to-r from-gray-700 to-gray-900">Halo, Arsitek.</h1>
              <p className="text-gray-400 mt-4 max-w-md">Kirimkan instruksi atau rekam meeting. Percakapan ini akan tersimpan berkelanjutan dalam satu sesi.</p>
            </div>
          ) : (
            <div className="max-w-4xl mx-auto w-full space-y-8 mt-10">
              {sessionChats.map((chat, idx) => (
                <div key={idx} className="space-y-6">
                  
                  {/* BUBBLE USER DENGAN TOMBOL EDIT */}
                  {chat.prompt && (
                    <div className="flex gap-4 group">
                      <div className="shrink-0 w-8 h-8 rounded-full bg-blue-100 flex items-center justify-center">
                        <User className="w-4 h-4 text-blue-700"/>
                      </div>
                      <div className="flex-1 flex items-end gap-2">
                        <div>
                          <p className="text-sm font-bold text-gray-800 mb-1">Anda</p>
                          <div className="text-gray-700 bg-gray-50 border border-gray-200 p-4 rounded-2xl rounded-tl-none w-fit max-w-[100%] whitespace-pre-wrap">
                            {chat.prompt}
                          </div>
                        </div>
                        {/* Tombol Edit (Hanya Muncul saat di-Hover) */}
                        <button 
                          onClick={() => setInputText(chat.prompt || "")} 
                          className="opacity-0 group-hover:opacity-100 p-2 text-gray-400 hover:text-blue-600 bg-white border border-gray-200 rounded-full shadow-sm transition-all duration-200" 
                          title="Edit Pesan"
                        >
                          <Edit3 className="w-4 h-4" />
                        </button>
                      </div>
                    </div>
                  )}

                  {/* BUBBLE AI DENGAN TOMBOL REGENERATE */}
                  {chat.triageData && (
                    <div className="flex gap-4 group">
                      <div className="shrink-0 w-8 h-8 rounded-full bg-gray-900 flex items-center justify-center">
                        <Image src="/logo_Lockin.png" alt="AI" width={16} height={16} className="invert"/>
                      </div>
                      <div className="flex-1 flex items-start gap-2">
                        <div className="w-full">
                          <p className="text-sm font-bold text-gray-800 mb-1">LockIn AI</p>
                          <TriageCard data={chat.triageData} />
                        </div>
                        {/* Tombol Regenerate (Hanya Muncul saat di-Hover) */}
                        <button 
                          onClick={() => {
                            const prevPrompt = chat.prompt || (idx > 0 ? sessionChats[idx-1].prompt : "");
                            if (prevPrompt) processMessage(prevPrompt);
                          }} 
                          className="opacity-0 group-hover:opacity-100 mt-6 p-2 text-gray-400 hover:text-blue-600 bg-white border border-gray-200 rounded-full shadow-sm transition-all duration-200 shrink-0" 
                          title="Generate Ulang"
                        >
                          <RotateCw className="w-4 h-4" />
                        </button>
                      </div>
                    </div>
                  )}
                  
                </div>
              ))}
              {isProcessing && (
                 <div className="flex gap-4">
                    <div className="shrink-0 w-8 h-8 rounded-full bg-gray-900 flex items-center justify-center"><Image src="/logo_Lockin.png" alt="AI" width={16} height={16} className="invert"/></div>
                    <div className="flex items-center gap-2 text-gray-500 bg-gray-50 p-4 rounded-2xl rounded-tl-none border border-gray-100 w-fit"><div className="w-4 h-4 border-2 border-gray-400 border-t-transparent rounded-full animate-spin"></div> Memproses...</div>
                 </div>
              )}
              <div ref={messagesEndRef} />
            </div>
          )}
        </div>

        {/* INPUT AREA (MIC & SCREEN SHARE) */}
        <div className="p-6 bg-white absolute bottom-0 left-0 w-full bg-gradient-to-t from-white via-white to-transparent pt-10">
          <div className="max-w-3xl mx-auto">
            <div className="bg-gray-50 border border-gray-300 rounded-3xl flex items-center px-4 py-3 shadow-sm focus-within:ring-2 focus-within:ring-blue-500 transition-all gap-2">
              {(isRecording || liveTranscript) && (
                <div className="flex items-center gap-2 text-[11px] text-gray-500 bg-white border border-gray-200 rounded-full px-3 py-1">
                  <span className="w-2 h-2 rounded-full bg-red-500 animate-pulse" />
                  <span className="max-w-[220px] truncate">{liveTranscript || "mendengarkan…"}</span>
                  <button onClick={simpanTranskrip} className="font-bold text-blue-600 hover:underline">simpan</button>
                </div>
              )}

              <input ref={berkasRef} type="file" accept=".txt,.md,.csv,.json,.log,image/png,image/jpeg,image/webp" className="hidden" onChange={(e) => unggahBerkas(e.target.files?.[0])} />

              {/* Satu tombol menu: rekam layar, rapat online, lampirkan berkas */}
              <div className="relative">
                <button
                  onClick={() => setMenuAkses((v) => !v)}
                  disabled={isProcessing}
                  title="Akses cepat"
                  className="p-2.5 rounded-full bg-white border text-gray-500 hover:text-blue-600"
                >
                  <Plus className="w-5 h-5" />
                </button>
                {menuAkses && (
                  <div className="absolute bottom-12 left-0 z-30 w-56 rounded-xl border border-gray-200 bg-white shadow-lg p-1">
                    <button onClick={() => { setMenuAkses(false); berkasRef.current?.click(); }} className="w-full text-left px-3 py-2 rounded-lg text-xs font-medium text-gray-700 hover:bg-gray-50 flex items-center gap-2">
                      <Paperclip className="w-4 h-4" /> Lampirkan berkas / gambar
                    </button>
                    <button onClick={() => { setMenuAkses(false); handleStartRecording("screen"); }} className="w-full text-left px-3 py-2 rounded-lg text-xs font-medium text-gray-700 hover:bg-gray-50 flex items-center gap-2">
                      <MonitorUp className="w-4 h-4" /> Rekam suara layar
                    </button>
                    <button onClick={() => { setMenuAkses(false); handleStartRecording("online"); }} className="w-full text-left px-3 py-2 rounded-lg text-xs font-medium text-gray-700 hover:bg-gray-50 flex items-center gap-2">
                      <Headphones className="w-4 h-4" /> Rapat online (mic + peserta)
                    </button>
                  </div>
                )}
              </div>

              <button onClick={() => isRecording && recordMode === "mic" ? handleStopRecording() : handleStartRecording("mic")} disabled={isProcessing} title="Rekam mikrofon" className={`p-2.5 rounded-full ${isRecording && recordMode === "mic" ? "bg-red-100 text-red-600 ring-2 ring-red-400" : "bg-white border text-gray-500 hover:text-blue-600"}`}>
                {isRecording && recordMode === "mic" ? <StopCircle className="w-5 h-5"/> : <Mic className="w-5 h-5"/>}
              </button>

              <input type="text" value={inputText} onChange={(e) => setInputText(e.target.value)} onKeyDown={(e) => { if (e.key === 'Enter') processMessage(inputText); }} placeholder="Kirim pesan ke LockIn AI..." className="flex-1 bg-transparent outline-none text-gray-800 placeholder-gray-400 px-2" disabled={isProcessing}/>
              <button onClick={() => processMessage(inputText)} disabled={isProcessing || !inputText.trim()} className={`p-2.5 rounded-full ${isProcessing || !inputText.trim() ? "bg-gray-300 text-gray-500" : "bg-gray-900 text-white hover:bg-blue-600"}`}><Send className="w-5 h-5 ml-0.5" /></button>
            </div>
          </div>
        </div>
      </div>

      <Toast state={toast} onClose={() => setToast(null)} />
    </div>
  );
}