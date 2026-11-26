"use client";

import { useState, useEffect, useTransition, useRef, useCallback } from "react";
import {
  StickyNote,
  Plus,
  Search,
  Loader2,
  Trash2,
  Edit,
  X,
  Folder,
  ImagePlus,
  Headphones,
  Play,
  RotateCw,
  AlertCircle,
} from "lucide-react";
import { getNotes, createNote, deleteNote, editNote } from "@/app/actions/note";
import { getProjects } from "@/app/actions/project";
import NotulenPlayer, { type NotulenRecord } from "@/components/NotulenPlayer";
import Toast from "@/components/Toast";
import { useAppPrefs } from "@/components/AppPreferencesProvider";

const MEETING_MARKER_GLOBAL_RE = /<!--\s*lockin-meeting:[a-zA-Z0-9_-]+\s*-->/g;
const MEETING_MARKER_CAPTURE_RE = /<!--\s*lockin-meeting:([a-zA-Z0-9_-]+)\s*-->/;

function extractMeetingIdFromNoteContent(content: string): string | null {
  const m = String(content || "").match(MEETING_MARKER_CAPTURE_RE);
  return m ? m[1] : null;
}

function stripMeetingMarkers(content: string): string {
  return String(content || "")
    .replace(MEETING_MARKER_GLOBAL_RE, "")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}

const NOTE_IMAGE_MD_RE = /!\[[^\]]*\]\((\/api\/file\/[^)\s]+|data:image\/[^)\s]+)\)/g;

function splitNoteContentAndImages(rawContent: string): {
  text: string;
  images: string[];
} {
  const stripped = stripMeetingMarkers(rawContent || "");
  const images: string[] = [];
  const withoutImgs = stripped.replace(NOTE_IMAGE_MD_RE, (_m, url: string) => {
    images.push(url);
    return "";
  });
  const text = withoutImgs
    .split(/\r?\n/)
    .map((line) => line.trimEnd())
    .join("\n")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
  return { text, images };
}

// Isi catatan bisa memuat gambar ![ket](url) dan markdown ringan:
// ## judul, - poin, **tebal**, `kode`, --- garis.
function inline(teks: string, kunci: string) {
  const bagian = teks.split(/(\*\*[^*]+\*\*|`[^`]+`)/g);
  return bagian.map((b, i) => {
    if (b.startsWith("**") && b.endsWith("**")) {
      return (
        <strong key={kunci + i} className="font-extrabold text-amber-900 dark:text-amber-200">
          {b.slice(2, -2)}
        </strong>
      );
    }
    if (b.startsWith("`") && b.endsWith("`")) {
      return (
        <code key={kunci + i} className="px-1 py-0.5 rounded bg-amber-100 dark:bg-amber-900/50 text-[0.9em]">
          {b.slice(1, -1)}
        </code>
      );
    }
    return <span key={kunci + i}>{b}</span>;
  });
}

function renderIsi(isi: string) {
  const baris = stripMeetingMarkers(isi).split(/\r?\n/);
  const keluar: React.ReactNode[] = [];

  baris.forEach((b, i) => {
    const g = b.trim().match(/^!\[[^\]]*\]\(([^)]+)\)$/);
    if (g) {
      const src = g[1];
      if (src.startsWith("data:image/") || src.startsWith("/api/file/")) {
        keluar.push(
          // eslint-disable-next-line @next/next/no-img-element
          <img
            key={i}
            src={src}
            alt="gambar catatan"
            className="rounded-xl border border-amber-200 dark:border-amber-800/50 max-h-72 my-2"
          />
        );
        return;
      }
    }
    if (/^---+$/.test(b.trim())) {
      keluar.push(<hr key={i} className="my-3 border-amber-200/70 dark:border-amber-800/40" />);
      return;
    }
    if (b.startsWith("### ")) {
      keluar.push(
        <h4 key={i} className="font-extrabold text-amber-900 dark:text-amber-200 mt-3 mb-1 text-sm">
          {inline(b.slice(4), "h4" + i)}
        </h4>
      );
      return;
    }
    if (b.startsWith("## ")) {
      keluar.push(
        <h3 key={i} className="font-extrabold text-amber-900 dark:text-amber-200 mt-4 mb-1.5 text-base">
          {inline(b.slice(3), "h3" + i)}
        </h3>
      );
      return;
    }
    if (b.startsWith("# ")) {
      keluar.push(
        <h2 key={i} className="font-extrabold text-amber-900 dark:text-amber-200 mt-4 mb-2 text-lg">
          {inline(b.slice(2), "h2" + i)}
        </h2>
      );
      return;
    }
    if (/^[-*] /.test(b)) {
      keluar.push(
        <div key={i} className="flex gap-2 text-sm leading-relaxed">
          <span className="text-amber-500">•</span>
          <span>{inline(b.slice(2), "li" + i)}</span>
        </div>
      );
      return;
    }
    if (!b.trim()) {
      keluar.push(<div key={i} className="h-1.5" />);
      return;
    }
    keluar.push(
      <p key={i} className="text-sm leading-relaxed whitespace-pre-wrap">
        {inline(b, "p" + i)}
      </p>
    );
  });

  return keluar;
}

type NoteItem = {
  id: string;
  title: string;
  content: string | null;
  projectId: string | null;
  createdAt: Date | string;
  project?: { name: string } | null;
  user?: { name: string | null } | null;
};

type ProjectItem = {
  id: string;
  name: string;
};

export default function NotesPage() {
  const { lang, t } = useAppPrefs();
  const locale = lang === "en" ? "en-US" : "id-ID";

  const [notes, setNotes] = useState<NoteItem[]>([]);
  const [projects, setProjects] = useState<ProjectItem[]>([]);
  const [isPending, startTransition] = useTransition();
  const [isLoadingFetch, setIsLoadingFetch] = useState(true);
  const [searchTerm, setSearchTerm] = useState("");

  const [isModalOpen, setIsModalOpen] = useState(false);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [editingMeetingId, setEditingMeetingId] = useState<string | null>(null);
  const [formData, setFormData] = useState({ title: "", content: "", projectId: "" });
  const [noteImages, setNoteImages] = useState<string[]>([]);
  const [isDraggingImage, setIsDraggingImage] = useState(false);
  const [unggahGambar, setUnggahGambar] = useState(false);
  const [toast, setToast] = useState<{ ok: boolean; msg: string } | null>(null);
  const gambarRef = useRef<HTMLInputElement | null>(null);

  const [notulenModal, setNotulenModal] = useState<{
    open: boolean;
    meetingId: string | null;
    noteTitle: string;
    loading: boolean;
    error: string | null;
    record: NotulenRecord | null;
  }>({
    open: false,
    meetingId: null,
    noteTitle: "",
    loading: false,
    error: null,
    record: null,
  });

  const openNotulenModal = useCallback(
    async (meetingId: string, noteTitle = "") => {
      setNotulenModal({
        open: true,
        meetingId,
        noteTitle,
        loading: true,
        error: null,
        record: null,
      });
      try {
        const res = await fetch(`/api/meeting/${encodeURIComponent(meetingId)}`);
        const data = await res.json().catch(() => ({}));
        if (!res.ok) {
          throw new Error(data?.error || t("notulen.loadError"));
        }
        setNotulenModal({
          open: true,
          meetingId,
          noteTitle: data.title || noteTitle,
          loading: false,
          error: null,
          record: data as NotulenRecord,
        });
      } catch (err: unknown) {
        const msg = err instanceof Error ? err.message : t("notulen.loadError");
        setNotulenModal((prev) => ({
          ...prev,
          loading: false,
          error: msg || t("notulen.loadError"),
        }));
      }
    },
    [t]
  );

  const closeNotulenModal = useCallback(() => {
    setNotulenModal((prev) => ({ ...prev, open: false }));
  }, []);

  const sisipGambar = async (file?: File | null) => {
    if (!file) return;
    if (!file.type.startsWith("image/")) {
      setToast({
        ok: false,
        msg: t(
          "notes.invalidImage",
          lang === "en"
            ? "Please choose an image file (PNG, JPG, WebP)."
            : "Pilih file gambar yang valid (PNG, JPG, WebP)."
        ),
      });
      return;
    }
    setUnggahGambar(true);
    try {
      const bmp = await createImageBitmap(file);
      const maks = 900;
      const skala = Math.min(1, maks / Math.max(bmp.width, bmp.height));
      const c = document.createElement("canvas");
      c.width = Math.max(1, Math.round(bmp.width * skala));
      c.height = Math.max(1, Math.round(bmp.height * skala));
      c.getContext("2d")!.drawImage(bmp, 0, 0, c.width, c.height);
      bmp.close?.();
      const blob = await new Promise<Blob | null>((ok) => c.toBlob(ok, "image/jpeg", 0.85));
      if (!blob) {
        setToast({ ok: false, msg: t("notes.uploadFail") });
        return;
      }
      const r = await fetch("/api/notes/img", {
        method: "POST",
        headers: { "Content-Type": "image/jpeg" },
        body: blob,
      });
      const j = await r.json().catch(() => ({}));
      if (!r.ok || !j.url) {
        setToast({ ok: false, msg: j.error || t("notes.uploadFail") });
        return;
      }
      setNoteImages((prev) => [...prev, String(j.url)]);
    } catch {
      setToast({ ok: false, msg: t("notes.uploadFail") });
    } finally {
      setUnggahGambar(false);
    }
  };

  const handleNoteImageFiles = async (fileList: FileList | File[] | null | undefined) => {
    const files = fileList ? Array.from(fileList) : [];
    for (const file of files) {
      await sisipGambar(file);
    }
  };

  const fetchData = async () => {
    setIsLoadingFetch(true);
    const [notesData, projectsData] = await Promise.all([getNotes(), getProjects()]);
    setNotes(notesData);
    setProjects(projectsData);
    setIsLoadingFetch(false);
  };

  useEffect(() => {
    let active = true;
    Promise.all([getNotes(), getProjects()])
      .then(([notesData, projectsData]) => {
        if (!active) return;
        setNotes(notesData);
        setProjects(projectsData);
        setIsLoadingFetch(false);
      })
      .catch(() => {
        if (active) setIsLoadingFetch(false);
      });
    return () => {
      active = false;
    };
  }, []);

  useEffect(() => {
    if (typeof window === "undefined") return;
    const mid = new URLSearchParams(window.location.search).get("meetingId")?.trim();
    if (!mid) return;
    let active = true;
    Promise.resolve().then(() => {
      if (active) void openNotulenModal(mid);
    });
    return () => {
      active = false;
    };
  }, [openNotulenModal]);

  useEffect(() => {
    if (!notulenModal.open) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") closeNotulenModal();
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [notulenModal.open, closeNotulenModal]);

  const filteredNotes = notes.filter((n) => {
    const q = searchTerm.toLowerCase();
    return (
      n.title.toLowerCase().includes(q) ||
      stripMeetingMarkers(n.content || "").toLowerCase().includes(q)
    );
  });

  const openModal = (note: NoteItem | null = null) => {
    if (note) {
      const mid = extractMeetingIdFromNoteContent(note.content || "");
      const { text, images } = splitNoteContentAndImages(note.content || "");
      setEditingId(note.id);
      setEditingMeetingId(mid);
      setNoteImages(images);
      setFormData({
        title: note.title,
        content: text,
        projectId: note.projectId || "",
      });
    } else {
      setEditingId(null);
      setEditingMeetingId(null);
      setNoteImages([]);
      setFormData({ title: "", content: "", projectId: "" });
    }
    setIsModalOpen(true);
  };

  const handleSaveNote = (e: React.FormEvent) => {
    e.preventDefault();
    if (!formData.title.trim()) return;
    if (!formData.content.trim() && noteImages.length === 0) return;

    const cleanText = stripMeetingMarkers(formData.content);
    const imagesMd = noteImages.map((u) => `![image](${u})`).join("\n");
    const body = [cleanText, imagesMd].filter(Boolean).join("\n\n");
    const finalContent =
      editingId && editingMeetingId
        ? `${body}${body ? "\n\n" : ""}<!-- lockin-meeting:${editingMeetingId} -->`
        : body;

    startTransition(async () => {
      if (editingId) {
        await editNote(editingId, formData.title, finalContent, formData.projectId);
      } else {
        await createNote(formData.title, finalContent, formData.projectId);
      }
      await fetchData();
      setIsModalOpen(false);
      setToast({ ok: true, msg: editingId ? t("notes.updatedToast") : t("notes.savedToast") });
    });
  };

  const handleDelete = (id: string) => {
    if (confirm(t("notes.confirmDelete"))) {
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
          <h1 className="text-3xl font-extrabold text-galaxy dark:text-slate-100 mb-1">
            {t("notes.title")}
          </h1>
          <p className="text-galaxy/60 dark:text-slate-400 text-sm">{t("notes.subtitle")}</p>
        </div>
        <div className="flex gap-3 w-full md:w-auto">
          <div className="relative w-full md:w-64">
            <Search className="absolute left-3 top-1/2 -translate-y-1/2 w-4 h-4 text-galaxy/40 dark:text-slate-400" />
            <input
              type="text"
              value={searchTerm}
              onChange={(e) => setSearchTerm(e.target.value)}
              placeholder={t("notes.searchPlaceholder")}
              className="w-full bg-white dark:bg-[#111827] border border-venus/50 dark:border-slate-700 rounded-xl pl-10 pr-4 py-2.5 text-sm text-galaxy dark:text-slate-100 placeholder:text-gray-400 dark:placeholder:text-slate-500 focus:outline-none focus:border-amber-400 shadow-sm"
            />
          </div>
          <button
            onClick={() => openModal()}
            className="bg-amber-500 text-white px-5 py-2.5 rounded-xl font-bold text-sm hover:bg-amber-600 transition-colors flex items-center shadow-md whitespace-nowrap cursor-pointer"
          >
            <Plus className="w-4 h-4 mr-2" /> {t("notes.newNote")}
          </button>
        </div>
      </div>

      {/* GRID CATATAN */}
      {isLoadingFetch ? (
        <div className="flex-1 flex items-center justify-center">
          <Loader2 className="w-8 h-8 text-amber-500 animate-spin" />
        </div>
      ) : (
        <>
          {filteredNotes.length === 0 ? (
            <div className="flex-1 flex flex-col items-center justify-center text-center mt-20">
              <div className="w-24 h-24 bg-amber-50 dark:bg-amber-950/50 rounded-full flex items-center justify-center mb-6 shadow-sm border border-amber-100 dark:border-amber-800/40">
                <StickyNote className="w-10 h-10 text-amber-400" />
              </div>
              <h2 className="text-xl font-extrabold text-galaxy dark:text-slate-100 mb-2">
                {t("notes.emptyTitle")}
              </h2>
              <p className="text-galaxy/55 dark:text-slate-400 text-sm mb-6 max-w-sm">
                {t("notes.emptyDesc")}
              </p>
              <button
                onClick={() => openModal()}
                className="bg-amber-500 text-white px-6 py-3 rounded-xl font-bold text-sm hover:bg-amber-600 transition-colors flex items-center shadow-md cursor-pointer"
              >
                <Plus className="w-4 h-4 mr-2" /> {t("notes.createFirst")}
              </button>
            </div>
          ) : (
            <div className="columns-1 md:columns-2 lg:columns-3 xl:columns-4 gap-6 space-y-6 pb-10">
              {filteredNotes.map((note) => {
                const meetingId = extractMeetingIdFromNoteContent(note.content || "");
                return (
                  <div
                    key={note.id}
                    className={`break-inside-avoid bg-[#FFFDF7] dark:bg-[#1B1914] rounded-3xl p-6 shadow-sm border border-amber-200/60 dark:border-amber-800/40 relative group hover:shadow-md transition-all ${
                      isPending ? "opacity-50" : ""
                    }`}
                  >
                    <div className="absolute top-4 right-4 flex items-center gap-2 opacity-0 group-hover:opacity-100 transition-opacity bg-[#FFFDF7]/85 dark:bg-[#1B1914]/90 backdrop-blur-sm p-1 rounded-lg">
                      <button
                        onClick={() => openModal(note)}
                        className="p-1.5 text-amber-900/45 dark:text-amber-300/60 hover:text-planetary dark:hover:text-blue-400 hover:bg-planetary/10 rounded-md transition-colors cursor-pointer"
                      >
                        <Edit className="w-4 h-4" />
                      </button>
                      <button
                        onClick={() => handleDelete(note.id)}
                        className="p-1.5 text-amber-900/45 dark:text-amber-300/60 hover:text-red-500 hover:bg-red-50 dark:hover:bg-red-950/50 rounded-md transition-colors cursor-pointer"
                      >
                        <Trash2 className="w-4 h-4" />
                      </button>
                    </div>

                    {(note.project || meetingId) && (
                      <div className="flex flex-wrap items-center gap-1.5 mb-3 pr-14">
                        {note.project && (
                          <span className="inline-flex items-center gap-1 text-[10px] font-bold text-planetary dark:text-blue-300 bg-sky-50 dark:bg-sky-950/60 px-2 py-1 rounded-md">
                            <Folder className="w-3 h-3" /> {note.project.name}
                          </span>
                        )}
                        {meetingId && (
                          <span className="inline-flex items-center gap-1 text-[10px] font-bold text-blue-700 dark:text-blue-300 bg-blue-100/80 dark:bg-blue-950/70 border border-blue-200/80 dark:border-blue-800/70 px-2 py-1 rounded-md">
                            <Headphones className="w-3 h-3" /> {t("notulen.badge")}
                          </span>
                        )}
                      </div>
                    )}

                    <h3 className="font-extrabold text-amber-950 dark:text-amber-100 text-[15px] leading-snug mb-2 pr-14 line-clamp-2">
                      {note.title}
                    </h3>
                    <div className="text-[13px] text-amber-900/80 dark:text-amber-100/80 leading-relaxed mb-4 max-h-40 overflow-hidden relative">
                      {renderIsi(note.content || "")}
                      <span className="absolute bottom-0 left-0 right-0 h-8 bg-gradient-to-t from-[#FFFDF7] dark:from-[#1B1914] to-transparent" />
                    </div>

                    <div className="flex items-center justify-between gap-2 mt-auto pt-4 border-t border-amber-100/50 dark:border-amber-800/30">
                      <span className="text-[10px] font-bold text-amber-900/50 dark:text-amber-300/60 truncate">
                        {note.user?.name ? note.user.name + " · " : ""}
                        {new Date(note.createdAt).toLocaleDateString(locale, {
                          day: "numeric",
                          month: "short",
                        })}
                      </span>
                      <div className="flex items-center gap-2 shrink-0">
                        {meetingId && (
                          <button
                            type="button"
                            onClick={() => void openNotulenModal(meetingId, note.title)}
                            className="inline-flex items-center gap-1 text-[10px] font-bold px-2.5 py-1 rounded-lg bg-blue-600 hover:bg-blue-700 text-white transition-colors cursor-pointer shadow-xs"
                          >
                            <Play className="w-2.5 h-2.5 fill-current" />
                            {t("notulen.openPlayer")}
                          </button>
                        )}
                        <button
                          onClick={() => openModal(note)}
                          className="text-[10px] font-bold text-planetary dark:text-blue-400 hover:underline cursor-pointer"
                        >
                          {t("notes.openLink")}
                        </button>
                      </div>
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </>
      )}

      {/* MODAL FORM NOTE */}
      {isModalOpen && (
        <div className="fixed inset-0 bg-galaxy/50 dark:bg-black/70 backdrop-blur-sm flex items-center justify-center z-[100] p-4">
          <div className="bg-white dark:bg-[#111827] border border-transparent dark:border-slate-800 w-full max-w-lg max-h-[90vh] overflow-y-auto custom-scrollbar rounded-3xl shadow-2xl relative pt-10 pb-6 px-8">
            <button
              onClick={() => setIsModalOpen(false)}
              className="absolute top-5 right-5 text-galaxy/40 dark:text-slate-400 hover:text-red-500 transition-colors cursor-pointer"
            >
              <X className="w-5 h-5" />
            </button>
            <h3 className="font-extrabold text-galaxy dark:text-slate-100 text-lg text-center mb-4">
              {editingId ? t("notes.modalEdit") : t("notes.modalNew")}
            </h3>

            {editingId && editingMeetingId && (
              <div className="mb-4 flex justify-center">
                <button
                  type="button"
                  onClick={() => {
                    const mid = editingMeetingId;
                    const title = formData.title;
                    setIsModalOpen(false);
                    void openNotulenModal(mid, title);
                  }}
                  className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl text-xs font-bold bg-blue-600 hover:bg-blue-700 text-white shadow-xs transition-colors cursor-pointer"
                >
                  <Headphones className="w-3.5 h-3.5" />
                  {t("notulen.openPlayer")}
                </button>
              </div>
            )}

            <form onSubmit={handleSaveNote} className="space-y-4">
              <div>
                <label className="block text-xs font-bold text-galaxy/75 dark:text-slate-300 mb-1.5">
                  {t("notes.fieldTitle")}
                </label>
                <input
                  type="text"
                  autoFocus
                  required
                  value={formData.title}
                  onChange={(e) => setFormData({ ...formData, title: e.target.value })}
                  placeholder={t("notes.placeholderTitle")}
                  className="w-full bg-amber-50/30 dark:bg-slate-800 border border-amber-200/60 dark:border-slate-700 rounded-xl px-4 py-3 text-sm focus:ring-2 focus:ring-amber-400/50 focus:outline-none font-medium text-amber-950 dark:text-slate-100 placeholder:text-gray-400 dark:placeholder:text-slate-500"
                />
              </div>

              <div>
                <label className="block text-xs font-bold text-galaxy/75 dark:text-slate-300 mb-1.5">
                  {t("notes.fieldContent")}
                </label>
                <textarea
                  required={noteImages.length === 0}
                  rows={6}
                  value={formData.content}
                  onChange={(e) => setFormData({ ...formData, content: e.target.value })}
                  placeholder={t("notes.placeholderContent")}
                  className="w-full bg-amber-50/30 dark:bg-slate-800 border border-amber-200/60 dark:border-slate-700 rounded-xl px-4 py-3 text-sm focus:ring-2 focus:ring-amber-400/50 focus:outline-none text-amber-900 dark:text-slate-100 placeholder:text-gray-400 dark:placeholder:text-slate-500 resize-none custom-scrollbar"
                />
              </div>

              {/* Dedicated Image Attachments / Upload Dropzone */}
              <div>
                <div className="flex items-center justify-between mb-1.5">
                  <label className="block text-xs font-bold text-galaxy/75 dark:text-slate-300">
                    {t(
                      "notes.imageAttachments",
                      lang === "en" ? "Image Attachments" : "Lampiran Gambar"
                    )}
                    {noteImages.length > 0 ? ` (${noteImages.length})` : ""}
                  </label>
                  <input
                    ref={gambarRef}
                    type="file"
                    multiple
                    accept="image/*"
                    className="hidden"
                    onChange={(e) => {
                      void handleNoteImageFiles(e.target.files);
                      e.target.value = "";
                    }}
                  />
                  <button
                    type="button"
                    disabled={unggahGambar}
                    onClick={() => gambarRef.current?.click()}
                    className="inline-flex items-center gap-1 text-[11px] font-bold text-planetary dark:text-blue-400 hover:underline cursor-pointer disabled:opacity-50"
                  >
                    {unggahGambar ? (
                      <Loader2 className="w-3 h-3 animate-spin" />
                    ) : (
                      <ImagePlus className="w-3 h-3" />
                    )}
                    {t("notes.insertImage")}
                  </button>
                </div>

                <div
                  onDragOver={(e) => {
                    e.preventDefault();
                    e.stopPropagation();
                    setIsDraggingImage(true);
                  }}
                  onDragLeave={(e) => {
                    e.preventDefault();
                    e.stopPropagation();
                    setIsDraggingImage(false);
                  }}
                  onDrop={(e) => {
                    e.preventDefault();
                    e.stopPropagation();
                    setIsDraggingImage(false);
                    if (e.dataTransfer?.files?.length) {
                      void handleNoteImageFiles(e.dataTransfer.files);
                    }
                  }}
                  className={`rounded-2xl border border-dashed p-3 transition-colors ${
                    isDraggingImage
                      ? "border-amber-500 bg-amber-50/70 dark:bg-amber-950/30"
                      : "border-amber-200/80 dark:border-slate-700 bg-amber-50/20 dark:bg-slate-800/40"
                  }`}
                >
                  {noteImages.length > 0 ? (
                    <div className="grid grid-cols-3 gap-2.5">
                      {noteImages.map((src, idx) => (
                        <div
                          key={`${src}-${idx}`}
                          className="relative group/img aspect-video rounded-xl overflow-hidden border border-amber-200/80 dark:border-slate-700 bg-white dark:bg-slate-900"
                        >
                          {/* eslint-disable-next-line @next/next/no-img-element */}
                          <img
                            src={src}
                            alt={lang === "en" ? "Attached image" : "Gambar lampiran"}
                            className="w-full h-full object-cover"
                          />
                          <button
                            type="button"
                            onClick={() =>
                              setNoteImages((prev) => prev.filter((_, i) => i !== idx))
                            }
                            aria-label={t("common.delete")}
                            className="absolute top-1.5 right-1.5 w-6 h-6 rounded-full bg-black/65 hover:bg-red-600 text-white flex items-center justify-center transition-colors cursor-pointer"
                          >
                            <X className="w-3.5 h-3.5" />
                          </button>
                        </div>
                      ))}
                      <button
                        type="button"
                        disabled={unggahGambar}
                        onClick={() => gambarRef.current?.click()}
                        className="aspect-video rounded-xl border border-dashed border-amber-300 dark:border-slate-600 flex flex-col items-center justify-center gap-1 text-[11px] font-bold text-amber-800/70 dark:text-slate-300 hover:bg-amber-50 dark:hover:bg-slate-800 transition-colors cursor-pointer disabled:opacity-50"
                      >
                        {unggahGambar ? (
                          <Loader2 className="w-4 h-4 animate-spin" />
                        ) : (
                          <Plus className="w-4 h-4" />
                        )}
                        <span>{lang === "en" ? "Add" : "Tambah"}</span>
                      </button>
                    </div>
                  ) : (
                    <button
                      type="button"
                      disabled={unggahGambar}
                      onClick={() => gambarRef.current?.click()}
                      className="w-full py-3 flex flex-col items-center justify-center gap-1 text-center text-xs text-amber-900/65 dark:text-slate-400 hover:text-amber-950 dark:hover:text-slate-200 transition-colors cursor-pointer disabled:opacity-50"
                    >
                      {unggahGambar ? (
                        <Loader2 className="w-5 h-5 animate-spin text-amber-500" />
                      ) : (
                        <ImagePlus className="w-5 h-5 text-amber-500" />
                      )}
                      <span className="font-semibold">
                        {lang === "en"
                          ? "Click or drag & drop images here"
                          : "Klik atau tarik & lepas gambar ke sini"}
                      </span>
                    </button>
                  )}
                </div>
              </div>

              <div>
                <label className="block text-xs font-bold text-galaxy/75 dark:text-slate-300 mb-1.5">
                  {t("notes.fieldProject")}
                </label>
                <select
                  value={formData.projectId}
                  onChange={(e) => setFormData({ ...formData, projectId: e.target.value })}
                  className="w-full bg-white dark:bg-slate-800 border border-venus/50 dark:border-slate-700 rounded-xl px-4 py-3 text-sm focus:ring-2 focus:ring-planetary/50 focus:outline-none appearance-none font-medium text-galaxy dark:text-slate-100"
                >
                  <option value="">{t("common.standalone")}</option>
                  {projects.map((proj) => (
                    <option key={proj.id} value={proj.id}>
                      {proj.name}
                    </option>
                  ))}
                </select>
              </div>

              <div className="pt-4">
                <button
                  type="submit"
                  disabled={isPending}
                  className="w-full bg-amber-500 text-white py-3.5 rounded-xl font-bold text-sm hover:bg-amber-600 transition-colors shadow-md flex items-center justify-center cursor-pointer"
                >
                  {isPending ? <Loader2 className="w-5 h-5 mr-2 animate-spin" /> : null}
                  {editingId ? t("common.saveChanges") : t("notes.saveNote")}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* MODAL NOTULEN REPLAY PLAYER */}
      {notulenModal.open && (
        <div
          className="fixed inset-0 bg-galaxy/50 dark:bg-black/75 backdrop-blur-sm flex items-center justify-center z-[110] p-4"
          onClick={closeNotulenModal}
          role="dialog"
          aria-modal="true"
        >
          <div
            className="bg-white dark:bg-[#111827] border border-gray-200 dark:border-slate-800 w-full max-w-3xl max-h-[88vh] rounded-3xl shadow-2xl overflow-hidden flex flex-col"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-center justify-between gap-3 px-6 py-4 border-b border-gray-100 dark:border-slate-800 bg-gray-50/70 dark:bg-slate-900/60 shrink-0">
              <div className="flex items-center gap-3 min-w-0">
                <div className="w-9 h-9 rounded-xl bg-blue-100 dark:bg-blue-950/70 text-blue-600 dark:text-blue-400 flex items-center justify-center shrink-0">
                  <Headphones className="w-5 h-5" />
                </div>
                <div className="min-w-0">
                  <p className="text-[11px] font-bold uppercase tracking-wider text-blue-600 dark:text-blue-400">
                    {t("notulen.playerTitle")}
                  </p>
                  <h3 className="font-extrabold text-galaxy dark:text-slate-100 text-base truncate">
                    {notulenModal.record?.title || notulenModal.noteTitle || t("notulen.badge")}
                  </h3>
                </div>
              </div>
              <button
                type="button"
                onClick={closeNotulenModal}
                aria-label={t("common.close")}
                className="p-2 rounded-xl text-galaxy/40 dark:text-slate-400 hover:text-red-500 hover:bg-gray-100 dark:hover:bg-slate-800 transition-colors cursor-pointer"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <div className="p-6 overflow-y-auto custom-scrollbar space-y-4">
              {notulenModal.loading ? (
                <div className="py-16 flex flex-col items-center justify-center gap-3 text-gray-500 dark:text-slate-400">
                  <Loader2 className="w-7 h-7 animate-spin text-blue-600 dark:text-blue-400" />
                  <p className="text-sm font-medium">{t("notulen.loading")}</p>
                </div>
              ) : notulenModal.error ? (
                <div className="py-10 flex flex-col items-center justify-center text-center gap-3">
                  <div className="w-12 h-12 rounded-2xl bg-red-50 dark:bg-red-950/50 text-red-600 dark:text-red-400 flex items-center justify-center">
                    <AlertCircle className="w-6 h-6" />
                  </div>
                  <p className="text-sm font-semibold text-red-700 dark:text-red-300">
                    {notulenModal.error}
                  </p>
                  {notulenModal.meetingId && (
                    <button
                      type="button"
                      onClick={() =>
                        void openNotulenModal(notulenModal.meetingId!, notulenModal.noteTitle)
                      }
                      className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl text-xs font-bold bg-blue-600 hover:bg-blue-700 text-white transition-colors cursor-pointer"
                    >
                      <RotateCw className="w-3.5 h-3.5" />
                      {t("notulen.retry")}
                    </button>
                  )}
                </div>
              ) : notulenModal.record ? (
                <NotulenPlayer
                  record={notulenModal.record}
                  lang={lang}
                  maxTranscriptHeightClass="max-h-96"
                />
              ) : null}
            </div>
          </div>
        </div>
      )}

      <Toast state={toast} onClose={() => setToast(null)} />
    </div>
  );
}
