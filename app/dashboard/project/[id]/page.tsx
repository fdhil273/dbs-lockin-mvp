"use client";

import { useState, useEffect, useTransition } from "react";
import { useParams, useRouter } from "next/navigation";
import Link from "next/link";
import { ArrowLeft, Plus, CheckCircle2, Trash2, Edit, Loader2, X, Users, StickyNote, CheckSquare } from "lucide-react";
import { getProjectById, addMemberToProject, updateMemberRole, removeMember, leaveProject } from "@/app/actions/project";
import { createTask, toggleTaskStatus, deleteTask, editTask } from "@/app/actions/task";
import { createNote, deleteNote, editNote } from "@/app/actions/note";
import { deleteAttachment } from "@/app/actions/attachment";
import { getFinances, addFinance, deleteFinance } from "@/app/actions/finance";
import { useAppPrefs } from "@/components/AppPreferencesProvider";

const formatFileSize = (bytes: number) =>
  bytes < 1024 * 1024
    ? `${Math.max(1, Math.round(bytes / 1024))} KB`
    : `${(bytes / (1024 * 1024)).toFixed(1)} MB`;

type AttachmentRow = {
  id: string;
  name: string;
  storedName: string;
  size: number;
  projectId: string;
  uploader?: { name: string | null } | null;
};

const IMAGE_EXT = ["png", "jpg", "jpeg", "webp", "gif"];
const FRAME_EXT = ["pdf", "txt", "csv", "md"];

// Sama dengan daftar di server (app/actions/attachment.ts). Yang di server tetap penentu.
const ALLOWED_UPLOAD_EXT = [
  ".pdf", ".png", ".jpg", ".jpeg", ".webp", ".gif",
  ".txt", ".csv", ".md",
  ".docx", ".xlsx", ".pptx",
  ".zip",
];
const MAX_UPLOAD_BYTES = 10 * 1024 * 1024;

const extOf = (name: string) => (name.split(".").pop() || "").toLowerCase();
const fileUrl = (file: AttachmentRow) => `/api/file/${file.projectId}/${file.storedName}`;

function FilePreviewModal({
  file, onClose, onPrev, onNext, posisi, tr,
}: {
  file: AttachmentRow; onClose: () => void; onPrev?: () => void; onNext?: () => void; posisi?: string; tr: (a: string, b: string) => string;
}) {
  const ext = extOf(file.name);
  const url = fileUrl(file);

  return (
    <div className="fixed inset-0 bg-galaxy/60 dark:bg-black/75 backdrop-blur-sm flex items-center justify-center z-[110] p-4" onClick={onClose}>
      <div className="bg-white w-full max-w-4xl rounded-3xl shadow-2xl overflow-hidden" onClick={(e) => e.stopPropagation()}>
        <div className="flex items-center justify-between gap-4 px-6 py-4 border-b border-venus/40">
          <div className="flex items-center gap-2 shrink-0">
            <button onClick={onPrev} disabled={!onPrev} className="w-8 h-8 rounded-lg border border-venus/50 text-galaxy/60 disabled:opacity-30 hover:border-planetary hover:text-planetary" title={tr("File sebelumnya", "Previous file")}>‹</button>
            <button onClick={onNext} disabled={!onNext} className="w-8 h-8 rounded-lg border border-venus/50 text-galaxy/60 disabled:opacity-30 hover:border-planetary hover:text-planetary" title={tr("File berikutnya", "Next file")}>›</button>
          </div>
          <div className="min-w-0 flex-1">
            <p className="font-extrabold text-galaxy text-sm truncate">{file.name}</p>
            <p className="text-[10px] font-bold text-galaxy/50 uppercase tracking-wider mt-0.5">
              {formatFileSize(file.size)} · {file.uploader?.name || tr("Anggota", "Member")}{posisi ? " · " + posisi : ""}
            </p>
          </div>
          <div className="flex items-center gap-4 shrink-0">
            <a href={url} download={file.name} className="text-xs font-extrabold text-planetary hover:underline">{tr("Unduh", "Download")}</a>
            <button onClick={onClose} className="text-galaxy/40 hover:text-red-500 transition-colors"><X className="w-5 h-5" /></button>
          </div>
        </div>

        <div className="p-4 bg-[#F8F9FB] max-h-[78vh] overflow-auto">
          {IMAGE_EXT.includes(ext) ? (
            // eslint-disable-next-line @next/next/no-img-element
            <img src={url} alt={file.name} className="max-h-[68vh] w-auto mx-auto rounded-xl shadow-sm" />
          ) : FRAME_EXT.includes(ext) ? (
            <iframe src={url} title={file.name} className="w-full h-[68vh] rounded-xl border border-venus/50 bg-white" />
          ) : (
            <div className="py-16 text-center">
              <p className="text-sm font-bold text-galaxy/60">{tr(`File .${ext} tidak bisa dipreview di browser.`, `Cannot preview .${ext} file in browser.`)}</p>
              <p className="text-xs text-galaxy/40 mt-1">{tr("Unduh dulu, buka pakai aplikasi Office / unzip.", "Download first, then open with Office / archive tool.")}</p>
              <a href={url} download={file.name} className="inline-block mt-5 bg-planetary text-white px-6 py-2.5 rounded-xl font-bold text-sm hover:bg-galaxy transition-colors">{tr("Unduh file", "Download file")}</a>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}

export default function ProjectDetail() {
  const { lang } = useAppPrefs();
  const tr = (idText: string, enText: string) => (lang === "en" ? enText : idText);
  const locale = lang === "en" ? "en-US" : "id-ID";
  const params = useParams();
  const router = useRouter();
  const projectId = params.id as string;

  const [project, setProject] = useState<any>(null);
  const [isLoading, setIsLoading] = useState(true);
  const [isPending, startTransition] = useTransition();

  // STATE MODAL LOKAL
  const [isTaskModalOpen, setIsTaskModalOpen] = useState(false);
  const [isNoteModalOpen, setIsNoteModalOpen] = useState(false);
  const [isMemberModalOpen, setIsMemberModalOpen] = useState(false);
  
  // STATE EDIT ID (Null = Create, Ada ID = Edit)
  const [editingTaskId, setEditingTaskId] = useState<string | null>(null);
  const [editingNoteId, setEditingNoteId] = useState<string | null>(null);

  // STATE FORM
  const [taskForm, setTaskForm] = useState({ title: "", quad: "Q1", dueDate: "", assigneeId: "" });
  const [noteForm, setNoteForm] = useState({ title: "", content: "" });
  const [memberEmail, setMemberEmail] = useState("");
  const [memberRole, setMemberRole] = useState("EDITOR");

  // STATE FILE UPLOAD
  const [isUploading, setIsUploading] = useState(false);
  const [uploadError, setUploadError] = useState("");
  const [uploadProgress, setUploadProgress] = useState(0);
  const [uploadLabel, setUploadLabel] = useState("");
  const [isDragging, setIsDragging] = useState(false);
  const [previewFile, setPreviewFile] = useState<AttachmentRow | null>(null);

  // KEUANGAN PROJECT (masuk/keluar yang ditempel ke project ini)
  const [keuangan, setKeuangan] = useState<any[]>([]);
  const [uangForm, setUangForm] = useState({ type: "OUT", amount: "", description: "" });

  const fetchProjectDetail = async (showLoader = true) => {
    if (showLoader) setIsLoading(true);
    const data = await getProjectById(projectId);
    if (!data) { router.push("/dashboard/project"); return; }
    setProject(data);
    setIsLoading(false);
  };

  useEffect(() => { fetchProjectDetail(); }, [projectId]);

  useEffect(() => {
    getFinances().then((rows) => setKeuangan(rows.filter((r: any) => r.projectId === projectId))).catch(() => {});
  }, [projectId]);

  // ================= HANDLER KEUANGAN =================
  const totalUang = keuangan.reduce((n, r) => n + (r.type === "IN" ? r.amount : -r.amount), 0);

  const simpanUang = async () => {
    const nominal = Number(String(uangForm.amount).replace(/\D/g, ""));
    if (!nominal) return alert("Nominal belum diisi.");
    const hari = new Date().toISOString().slice(0, 10);
    await addFinance(uangForm.type, nominal, uangForm.description || "-", hari, projectId);
    const rows = await getFinances();
    setKeuangan(rows.filter((r: any) => r.projectId === projectId));
    setUangForm({ type: "OUT", amount: "", description: "" });
  };

  const hapusUang = async (id: string) => {
    if (!confirm("Hapus catatan keuangan ini?")) return;
    await deleteFinance(id);
    setKeuangan(keuangan.filter((r) => r.id !== id));
  };

  // ================= HANDLER TASKS =================
  const handleToggleTask = (taskId: string, currentStatus: string) => {
    startTransition(async () => { await toggleTaskStatus(taskId, currentStatus); await fetchProjectDetail(); });
  };

  const handleDeleteTask = (taskId: string) => {
    if(confirm("Hapus tugas ini?")) {
      startTransition(async () => { await deleteTask(taskId); await fetchProjectDetail(); });
    }
  };

  const openTaskModal = (task: any = null) => {
    if (task) {
      setEditingTaskId(task.id);
      const dateStr = task.dueDate ? new Date(task.dueDate).toISOString().split('T')[0] : "";
      setTaskForm({ title: task.title, quad: task.quadrant, dueDate: dateStr, assigneeId: task.assigneeId || "" });
    } else {
      setEditingTaskId(null);
      setTaskForm({ title: "", quad: "Q1", dueDate: "", assigneeId: "" });
    }
    setIsTaskModalOpen(true);
  };

  const handleSaveTask = (e: React.FormEvent) => {
    e.preventDefault();
    if (!taskForm.title.trim()) return;
    
    startTransition(async () => {
      if (editingTaskId) {
        await editTask(editingTaskId, taskForm.title, taskForm.quad, taskForm.dueDate, projectId, "TASK", undefined, undefined, taskForm.assigneeId);
      } else {
        await createTask(taskForm.title, taskForm.quad, taskForm.dueDate, projectId, "TASK", undefined, undefined, taskForm.assigneeId);
      }
      await fetchProjectDetail();
      setIsTaskModalOpen(false);
    });
  };

  // ================= HANDLER NOTES =================
  const handleDeleteNote = (noteId: string) => {
    if(confirm("Hapus catatan ini?")) {
      startTransition(async () => { await deleteNote(noteId); await fetchProjectDetail(); });
    }
  };

  const openNoteModal = (note: any = null) => {
    if (note) {
      setEditingNoteId(note.id);
      setNoteForm({ title: note.title, content: note.content });
    } else {
      setEditingNoteId(null);
      setNoteForm({ title: "", content: "" });
    }
    setIsNoteModalOpen(true);
  };

  const handleSaveNote = (e: React.FormEvent) => {
    e.preventDefault();
    if (!noteForm.title.trim()) return;

    startTransition(async () => {
      if (editingNoteId) {
        await editNote(editingNoteId, noteForm.title, noteForm.content);
      } else {
        await createNote(noteForm.title, noteForm.content, projectId);
      }
      await fetchProjectDetail();
      setIsNoteModalOpen(false);
    });
  };

  // ================= HANDLER MEMBERS =================
  const handleAddMember = (e: React.FormEvent) => {
    e.preventDefault();
    if (!memberEmail.trim()) return;

    startTransition(async () => {
      const result = await addMemberToProject(projectId, memberEmail, memberRole);
      if (result.error) {
        alert(result.error);
      } else {
        await fetchProjectDetail(false);
        setIsMemberModalOpen(false);
        setMemberEmail("");
        setMemberRole("EDITOR");
      }
    });
  };

  const handleMemberRole = (memberId: string, role: string) => {
    startTransition(async () => {
      const result = await updateMemberRole(projectId, memberId, role);
      if (result?.error) alert(result.error);
      await fetchProjectDetail(false);
    });
  };

  const handleRemoveMember = (memberId: string, name: string) => {
    if (!confirm(`Keluarkan ${name} dari project ini?`)) return;
    startTransition(async () => {
      const result = await removeMember(projectId, memberId);
      if (result?.error) alert(result.error);
      await fetchProjectDetail(false);
    });
  };

  const handleLeaveProject = () => {
    if (!confirm("Keluar dari project ini? Kamu tidak akan bisa membukanya lagi kecuali diundang ulang.")) return;
    startTransition(async () => {
      const result = await leaveProject(projectId);
      if (result?.error) { alert(result.error); return; }
      router.push("/dashboard/project");
    });
  };

  // ================= HANDLER FILES =================
  // Upload lewat XHR ke route handler: server action tidak memberi event progress.
  const uploadOneFile = (file: File) =>
    new Promise<string | null>((resolve) => {
      const xhr = new XMLHttpRequest();
      xhr.open("POST", `/api/projects/${projectId}/upload`);
      xhr.upload.onprogress = (ev) => {
        if (ev.lengthComputable) setUploadProgress(Math.round((ev.loaded / ev.total) * 100));
      };
      xhr.onload = () => {
        try {
          const data = JSON.parse(xhr.responseText);
          resolve(data.error || null);
        } catch {
          resolve("Gagal mengunggah file.");
        }
      };
      xhr.onerror = () => resolve("Koneksi ke server gagal.");

      const formData = new FormData();
      formData.append("projectId", projectId);
      formData.append("file", file);
      xhr.send(formData);
    });

  const handleFiles = async (files: File[]) => {
    if (files.length === 0) return;

    setUploadError("");
    setIsUploading(true);

    for (const file of files) {
      const ext = `.${extOf(file.name)}`;
      if (!ALLOWED_UPLOAD_EXT.includes(ext)) { setUploadError(`Tipe ${ext} tidak diizinkan.`); continue; }
      if (file.size > MAX_UPLOAD_BYTES) { setUploadError(`${file.name} lebih dari 10 MB.`); continue; }

      setUploadLabel(files.length > 1 ? file.name : "");
      setUploadProgress(0);
      const error = await uploadOneFile(file);
      if (error) setUploadError(error);
    }

    setIsUploading(false);
    setUploadProgress(0);
    setUploadLabel("");
    await fetchProjectDetail(false);
  };

  const handleUploadFile = (e: React.ChangeEvent<HTMLInputElement>) => {
    const files = Array.from(e.target.files || []);
    e.target.value = ""; // biar file yang sama bisa dipilih lagi setelah gagal
    handleFiles(files);
  };

  const handleDrop = (e: React.DragEvent) => {
    e.preventDefault();
    setIsDragging(false);
    if (project?.myRole === "VIEWER") return;
    handleFiles(Array.from(e.dataTransfer.files || []));
  };

  const handleDragOver = (e: React.DragEvent) => {
    e.preventDefault();
    if (!isUploading && project?.myRole !== "VIEWER") setIsDragging(true);
  };

  const handleDeleteFile = (fileId: string) => {
    if (!confirm("Hapus file ini?")) return;
    startTransition(async () => {
      const result = await deleteAttachment(fileId);
      if (result?.error) alert(result.error);
      await fetchProjectDetail(false);
    });
  };

  if (isLoading) return <div className="h-full flex items-center justify-center"><Loader2 className="w-10 h-10 text-planetary animate-spin" /></div>;

  const isOwner = project.myRole === "OWNER";
  const canEdit = project.myRole !== "VIEWER";

  const totalTasks = project.tasks?.length || 0;
  const doneTasks = project.tasks?.filter((t: any) => t.status === "DONE").length || 0;
  const progressPercentage = totalTasks === 0 ? 0 : Math.round((doneTasks / totalTasks) * 100);
  
  let projectStatus = "DRAFT";
  let statusColor = "bg-galaxy/10 text-galaxy/60";
  if (totalTasks > 0 && progressPercentage < 100) {
    projectStatus = "IN PROGRESS"; statusColor = "bg-sky-100 text-sky-600";
  } else if (totalTasks > 0 && progressPercentage === 100) {
    projectStatus = "COMPLETED"; statusColor = "bg-emerald-100 text-emerald-600";
  }

  return (
    <div className="p-8 h-full max-w-6xl mx-auto flex flex-col overflow-y-auto">
      <Link href="/dashboard/project" className="flex items-center text-planetary font-bold text-sm mb-6 hover:opacity-70 transition-opacity w-fit">
        <ArrowLeft className="w-4 h-4 mr-2" /> {tr("Kembali ke Projects", "Back to Projects")}
      </Link>

      <div className="bg-white rounded-3xl p-8 shadow-sm border border-venus/30 mb-8 relative">
        <div className="flex flex-col md:flex-row md:justify-between md:items-start mb-6 gap-4">
          <div className="flex-1">
            <h1 className="text-3xl md:text-5xl font-extrabold text-galaxy mb-3 leading-tight break-words">{project.name}</h1>
            <p className="text-galaxy/50 text-sm md:text-base max-w-xl">{tr("Workspace ringkas untuk memantau perkembangan dan mencatat ide-ide project secara terfokus.", "Focused workspace to track progress and capture project notes.")}</p>
          </div>
          <div className="flex flex-col items-start md:items-end gap-2 shrink-0 mt-2 md:mt-0">
            <span className={`px-4 py-2 rounded-full text-xs font-extrabold tracking-widest uppercase w-fit h-fit ${statusColor}`}>
              {projectStatus}
            </span>
            <span className="px-3 py-1 rounded-full text-[10px] font-extrabold tracking-widest uppercase bg-milkyway border border-venus/60 text-galaxy/70">
              {tr("Kamu:", "You:")} {project.myRole}
            </span>
          </div>
        </div>
        <div className="bg-milkyway/50 p-4 rounded-2xl border border-venus/40 mt-4">
          <div className="flex justify-between text-sm font-bold text-galaxy/70 mb-2">
            <span>Workspace Progress</span>
            <span className={progressPercentage === 100 ? "text-emerald-500" : "text-planetary"}>{progressPercentage}% {tr("Selesai", "Completed")} ({doneTasks}/{totalTasks} {tr("Tugas", "Tasks")})</span>
          </div>
          <div className="h-3 w-full bg-venus/50 rounded-full overflow-hidden">
            <div className={`h-full rounded-full transition-all duration-1000 ${progressPercentage === 100 ? 'bg-emerald-500' : 'bg-[#1e3a8a]'}`} style={{ width: `${progressPercentage}%` }}></div>
          </div>
        </div>
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-3 gap-6 pb-10">
        
        {/* KOLOM KIRI */}
        <div className="lg:col-span-2 space-y-6">
          {/* TASKS */}
          <div className="bg-white rounded-3xl p-6 shadow-sm border border-venus/30 flex flex-col h-[400px]">
            <div className="flex justify-between items-center mb-6 pb-4 border-b border-venus/30 shrink-0">
              <h3 className="font-extrabold text-galaxy flex items-center gap-2 text-lg"><CheckSquare className="w-5 h-5 text-planetary" /> Project Tasks</h3>
              {canEdit && (
                <button onClick={() => openTaskModal()} className="px-3 py-1.5 rounded-lg bg-sky/20 text-planetary font-bold text-sm flex items-center gap-2 hover:bg-planetary hover:text-white transition-colors">
                  <Plus className="w-4 h-4" /> Add Task
                </button>
              )}
            </div>
            <div className="flex-1 overflow-y-auto space-y-3 pr-2 custom-scrollbar">
              {project.tasks?.length === 0 ? (
                <div className="h-full flex flex-col items-center justify-center opacity-50"><CheckSquare className="w-12 h-12 mb-3 text-galaxy/30" /><p className="text-sm font-bold text-galaxy/50">{tr("Belum ada tugas.", "No tasks yet.")}</p></div>
              ) : (
                project.tasks?.map((task: any) => (
                  <div key={task.id} className={`flex items-center justify-between p-3.5 border border-venus/50 bg-[#F8F9FB] hover:bg-white rounded-xl group transition-all ${isPending ? "opacity-50" : ""}`}>
                    <div className="flex items-center gap-3">
                      <button onClick={() => canEdit && handleToggleTask(task.id, task.status)} className={`hover:scale-110 transition-transform ${canEdit ? "" : "cursor-default"}`}>
                        <CheckCircle2 className={`w-5 h-5 ${task.status === "DONE" ? "text-emerald-500" : "text-galaxy/30 hover:text-emerald-300"}`} />
                      </button>
                      <div>
                        <p className={`text-sm font-bold ${task.status === "DONE" ? "text-galaxy/40 line-through" : "text-galaxy"}`}>{task.title}</p>
                        <span className={`text-[10px] font-extrabold tracking-wider px-2 py-0.5 rounded-md mt-1 inline-block ${task.quadrant === 'Q1' ? 'bg-red-100 text-red-600' : task.quadrant === 'Q2' ? 'bg-sky-100 text-sky-600' : task.quadrant === 'Q3' ? 'bg-amber-100 text-amber-600' : 'bg-slate-100 text-slate-600'}`}>{task.quadrant}</span>
                        <span className="text-[10px] font-bold text-planetary ml-2">👤 {task.assignee?.name || task.user?.name || tr("belum ditugaskan", "unassigned")}</span>
                      </div>
                    </div>
                    <div className="flex items-center gap-3">
                      {task.dueDate && <span className="text-[11px] text-galaxy/50 font-bold hidden sm:block bg-white px-2 py-1 border border-venus/50 rounded-lg">🗓️ {new Date(task.dueDate).toLocaleDateString(locale, { day: 'numeric', month: 'short' })}</span>}
                      {canEdit && (
                        <>
                          <button onClick={() => openTaskModal(task)} className="text-galaxy/30 hover:text-planetary opacity-0 group-hover:opacity-100 transition-opacity"><Edit className="w-4 h-4" /></button>
                          <button onClick={() => handleDeleteTask(task.id)} className="text-galaxy/30 hover:text-red-500 opacity-0 group-hover:opacity-100 transition-opacity"><Trash2 className="w-4 h-4" /></button>
                        </>
                      )}
                    </div>
                  </div>
                ))
              )}
            </div>
          </div>

          {/* MEMBERS */}
          <div className="bg-white rounded-3xl p-6 shadow-sm border border-venus/30">
            <div className="flex justify-between items-center mb-4 pb-4 border-b border-venus/30">
              <h3 className="font-extrabold text-galaxy flex items-center gap-2"><Users className="w-5 h-5 text-galaxy/50" /> Project Members</h3>
              {isOwner && (
                <button onClick={() => setIsMemberModalOpen(true)} className="px-3 py-1.5 rounded-lg bg-sky/20 text-planetary font-bold text-sm flex items-center gap-2 hover:bg-planetary hover:text-white transition-colors">
                  <Plus className="w-4 h-4" /> Add Member
                </button>
              )}
            </div>
            <div className="grid grid-cols-1 md:grid-cols-2 gap-4 mt-4">
              <div className="flex items-center gap-4 p-3 border border-venus/50 bg-milkyway rounded-xl">
                <div className="w-10 h-10 rounded-full bg-[#1e3a8a] text-white flex items-center justify-center font-bold shadow-inner">M</div>
                <div className="flex-1 min-w-0">
                  <p className="font-bold text-galaxy text-sm">Me (Owner)</p>
                  <p className="text-[10px] text-galaxy/50 uppercase tracking-widest font-bold">{tr("Pemilik project", "Project owner")}</p>
                </div>
              </div>

              {project.members?.map((mem: any) => (
                <div key={mem.id} className="flex items-center gap-3 p-3 border border-venus/50 bg-white rounded-xl">
                  <div className="w-10 h-10 rounded-full bg-planetary text-white flex items-center justify-center font-bold shadow-inner shrink-0">{mem.user.name.charAt(0).toUpperCase()}</div>
                  <div className="flex-1 min-w-0">
                    <p className="font-bold text-galaxy text-sm line-clamp-1">{mem.user.name}</p>
                    <p className="text-[10px] text-galaxy/50 font-bold truncate">{mem.user.email}</p>
                  </div>
                  {isOwner ? (
                    <div className="flex items-center gap-1.5 shrink-0">
                      <select
                        value={mem.role}
                        onChange={(e) => handleMemberRole(mem.id, e.target.value)}
                        disabled={isPending}
                        className="text-[10px] font-extrabold tracking-wider uppercase bg-milkyway border border-venus/60 rounded-lg px-2 py-1 text-galaxy/70 outline-none"
                      >
                        <option value="EDITOR">Editor</option>
                        <option value="VIEWER">Viewer</option>
                      </select>
                      <button onClick={() => handleRemoveMember(mem.id, mem.user.name)} className="text-galaxy/30 hover:text-red-500 transition-colors" title={tr("Keluarkan anggota", "Remove member")}>
                        <Trash2 className="w-4 h-4" />
                      </button>
                    </div>
                  ) : (
                    <span className="text-[10px] font-extrabold tracking-wider uppercase px-2 py-1 rounded-lg bg-milkyway border border-venus/60 text-galaxy/60 shrink-0">
                      {mem.role}
                    </span>
                  )}
                </div>
              ))}
            </div>

            {!isOwner && (
              <div className="mt-5 pt-4 border-t border-venus/30 flex justify-end">
                <button onClick={handleLeaveProject} disabled={isPending} className="px-3 py-1.5 rounded-lg bg-white border border-venus/60 text-red-500 font-bold text-sm hover:bg-red-50 transition-colors">
                  {tr("Keluar dari Project", "Leave Project")}
                </button>
              </div>
            )}
          </div>
          {/* KEUANGAN PROJECT */}
          <div className="bg-white rounded-3xl p-6 shadow-sm border border-venus/30">
            <div className="flex justify-between items-center mb-4 pb-4 border-b border-venus/30">
              <h3 className="font-extrabold text-galaxy">{tr("Keuangan Project", "Project Finance")}</h3>
              <span className={`text-sm font-extrabold ${totalUang >= 0 ? "text-emerald-600" : "text-red-500"}`}>
                {totalUang >= 0 ? "+" : "-"}Rp {Math.abs(totalUang).toLocaleString(locale)}
              </span>
            </div>

            <div className="space-y-2 mb-4 max-h-56 overflow-auto">
              {keuangan.length === 0 ? (
                <p className="text-xs text-galaxy/40 py-4 text-center">{tr("Belum ada catatan uang untuk project ini.", "No finance entries for this project yet.")}</p>
              ) : (
                keuangan.map((r) => (
                  <div key={r.id} className="flex items-center gap-3 p-2.5 rounded-xl bg-[#F8F9FB] border border-venus/20">
                    <span className={`text-[10px] font-extrabold px-2 py-1 rounded-lg ${r.type === "IN" ? "bg-emerald-100 text-emerald-700" : "bg-red-50 text-red-600"}`}>
                      {r.type === "IN" ? tr("MASUK", "IN") : tr("KELUAR", "OUT")}
                    </span>
                    <span className="flex-1 min-w-0 text-xs font-bold text-galaxy truncate">{r.description || "-"}</span>
                    <span className="text-xs font-extrabold text-galaxy/70">Rp {r.amount.toLocaleString(locale)}</span>
                    <button onClick={() => hapusUang(r.id)} className="text-galaxy/30 hover:text-red-500"><Trash2 className="w-3.5 h-3.5" /></button>
                  </div>
                ))
              )}
            </div>

            <div className="flex flex-wrap gap-2 items-center">
              <select
                value={uangForm.type}
                onChange={(e) => setUangForm({ ...uangForm, type: e.target.value })}
                className="px-3 py-2 rounded-xl border border-venus/50 text-xs font-bold text-galaxy bg-white"
              >
                <option value="OUT">{tr("Keluar", "Expense")}</option>
                <option value="IN">{tr("Masuk", "Income")}</option>
              </select>
              <input
                value={uangForm.amount}
                onChange={(e) => setUangForm({ ...uangForm, amount: e.target.value })}
                placeholder={tr("Nominal (Rp)", "Amount")}
                inputMode="numeric"
                className="flex-1 min-w-[110px] px-3 py-2 rounded-xl border border-venus/50 text-xs text-galaxy"
              />
              <input
                value={uangForm.description}
                onChange={(e) => setUangForm({ ...uangForm, description: e.target.value })}
                placeholder={tr("Keterangan", "Description")}
                className="flex-[2] min-w-[140px] px-3 py-2 rounded-xl border border-venus/50 text-xs text-galaxy"
              />
              <button onClick={simpanUang} className="px-4 py-2 rounded-xl bg-planetary text-white text-xs font-extrabold hover:bg-galaxy">{tr("Tambah", "Add")}</button>
            </div>
            <Link href="/dashboard/keuangan" className="inline-block mt-3 text-[11px] font-bold text-planetary hover:underline">
              {tr("Buka halaman Keuangan lengkap →", "Open full Finance page →")}
            </Link>
          </div>

          {/* FILES */}
          <div
            className={`bg-white rounded-3xl p-6 shadow-sm border transition-colors ${isDragging ? "border-planetary bg-planetary/5" : "border-venus/30"}`}
            onDragOver={handleDragOver}
            onDragLeave={() => setIsDragging(false)}
            onDrop={handleDrop}
          >
            <div className="flex justify-between items-center mb-4 pb-4 border-b border-venus/30">
              <h3 className="font-extrabold text-galaxy flex items-center gap-2">Project Files</h3>
              <div className="flex items-center gap-2">
                <a href={`/api/projects/${projectId}/export`} className="px-3 py-1.5 rounded-lg bg-white border border-venus/50 text-galaxy/70 font-bold text-xs hover:border-planetary hover:text-planetary transition-colors">Export CSV</a>
                {canEdit && (
                  <label className={`px-3 py-1.5 rounded-lg bg-sky/20 text-planetary font-bold text-sm flex items-center gap-2 transition-colors ${isUploading ? "opacity-50 cursor-wait" : "cursor-pointer hover:bg-planetary hover:text-white"}`}>
                    {isUploading ? <Loader2 className="w-4 h-4 animate-spin" /> : <Plus className="w-4 h-4" />}
                    {isUploading ? tr("Mengunggah...", "Uploading...") : "Upload File"}
                    <input type="file" multiple className="hidden" onChange={handleUploadFile} disabled={isUploading} accept=".pdf,.png,.jpg,.jpeg,.webp,.gif,.txt,.csv,.md,.docx,.xlsx,.pptx,.zip" />
                  </label>
                )}
              </div>
            </div>

            {isUploading && (
              <div className="mb-3">
                <div className="flex justify-between text-[10px] font-bold text-galaxy/60 mb-1">
                  <span className="truncate max-w-[70%]">{uploadLabel || tr("Mengunggah file...", "Uploading file...")}</span>
                  <span>{uploadProgress}%</span>
                </div>
                <div className="h-1.5 w-full bg-venus/50 rounded-full overflow-hidden">
                  <div className="h-full bg-planetary transition-all duration-200" style={{ width: `${uploadProgress}%` }} />
                </div>
              </div>
            )}

            {uploadError && <p className="text-xs font-bold text-red-500 mb-3">{uploadError}</p>}

            <div className="space-y-2">
              {project.attachments?.length === 0 ? (
                <div className="py-6 text-center opacity-50">
                  <p className="text-sm font-bold text-galaxy/50">{tr("Belum ada file.", "No files yet.")}</p>
                  <p className="text-[11px] text-galaxy/40 mt-1">{canEdit ? tr("Tarik file ke sini, atau klik Upload File.", "Drop files here or click Upload File.") : tr("Belum ada file dari tim.", "No team files yet.")}</p>
                  <p className="text-[11px] text-galaxy/40">{tr("PDF, gambar, Office, zip. Maks 10 MB per file.", "PDF, images, Office, zip. Max 10 MB per file.")}</p>
                </div>
              ) : (
                project.attachments?.map((file: any) => (
                  <div key={file.id} className="flex items-center justify-between gap-3 p-3 border border-venus/50 bg-[#F8F9FB] hover:bg-white rounded-xl group transition-all">
                    <div className="flex items-center gap-3 min-w-0">
                      <button onClick={() => setPreviewFile(file)} className="shrink-0 w-10 h-10 rounded-lg overflow-hidden border border-venus/60 bg-white flex items-center justify-center hover:ring-2 hover:ring-planetary/40 transition-all">
                        {IMAGE_EXT.includes(extOf(file.name)) ? (
                          // eslint-disable-next-line @next/next/no-img-element
                          <img src={fileUrl(file)} alt={file.name} className="w-full h-full object-cover" />
                        ) : (
                          <span className="text-[10px] font-extrabold text-galaxy/50 uppercase">{extOf(file.name)}</span>
                        )}
                      </button>
                      <div className="min-w-0">
                        <button onClick={() => setPreviewFile(file)} className="block text-left max-w-full">
                          <p className="text-sm font-bold text-galaxy truncate hover:text-planetary transition-colors">{file.name}</p>
                        </button>
                        <p className="text-[10px] text-galaxy/50 font-bold uppercase tracking-wider mt-0.5">
                          {formatFileSize(file.size)} · {file.uploader?.name || tr("Anggota", "Member")} · {new Date(file.createdAt).toLocaleDateString(locale, { day: "numeric", month: "short" })}
                        </p>
                      </div>
                    </div>
                    <div className="flex items-center gap-3 shrink-0">
                      <a href={`/api/file/${file.projectId}/${file.storedName}`} download={file.name} target="_blank" rel="noreferrer" className="text-[11px] font-extrabold text-planetary hover:underline">{tr("Unduh", "Download")}</a>
                      {canEdit && (
                        <button onClick={() => handleDeleteFile(file.id)} className="text-galaxy/30 hover:text-red-500 transition-colors"><Trash2 className="w-4 h-4" /></button>
                      )}
                    </div>
                  </div>
                ))
              )}
            </div>
          </div>
        </div>

        {/* KOLOM KANAN: NOTES */}
        <div className="bg-white rounded-3xl p-6 shadow-sm border border-venus/30 flex flex-col h-[520px]">
          <div className="flex justify-between items-center mb-6 pb-4 border-b border-venus/30 shrink-0">
            <h3 className="font-extrabold text-galaxy flex items-center gap-2 text-lg"><StickyNote className="w-5 h-5 text-amber-500" /> Project Notes</h3>
            {canEdit && (
              <button onClick={() => openNoteModal()} className="px-3 py-1.5 rounded-lg bg-amber-50 text-amber-600 font-bold text-sm flex items-center gap-2 hover:bg-amber-100 transition-colors">
                <Plus className="w-4 h-4" /> Add Note
              </button>
            )}
          </div>
          <div className="flex-1 overflow-y-auto space-y-4 pr-2 custom-scrollbar">
            {project.notes?.length === 0 ? (
              <div className="h-full flex flex-col items-center justify-center opacity-50"><StickyNote className="w-12 h-12 mb-3 text-galaxy/30" /><p className="text-sm font-bold text-galaxy/50">{tr("Belum ada catatan.", "No notes yet.")}</p></div>
            ) : (
              project.notes?.map((note: any) => (
                <div key={note.id} className={`bg-[#FFFDF7] border border-amber-200/60 p-4 rounded-2xl relative group hover:shadow-sm transition-all ${isPending ? "opacity-50" : ""}`}>
                  <div className="absolute top-3 right-3 flex items-center gap-2 opacity-0 group-hover:opacity-100 transition-opacity">
                    {canEdit && (
                      <>
                        <button onClick={() => openNoteModal(note)} className="text-amber-900/30 hover:text-planetary"><Edit className="w-4 h-4" /></button>
                        <button onClick={() => handleDeleteNote(note.id)} className="text-amber-900/30 hover:text-red-500"><Trash2 className="w-4 h-4" /></button>
                      </>
                    )}
                  </div>
                  <h4 className="font-bold text-amber-950 text-sm mb-2 pr-10">{note.title}</h4>
                  <p className="text-xs text-amber-900/70 whitespace-pre-wrap leading-relaxed">{note.content}</p>
                </div>
              ))
            )}
          </div>
        </div>
      </div>

      {/* ================= MODALS ================= */}
      {/* 1. MODAL TASK (Otomatis Handle Edit/Create) */}
      {isTaskModalOpen && (
        <div className="fixed inset-0 bg-galaxy/50 dark:bg-black/70 backdrop-blur-sm flex items-center justify-center z-[100] p-4">
          <div className="bg-white w-full max-w-sm rounded-3xl shadow-2xl overflow-hidden relative pt-10 pb-6 px-8">
            <button onClick={() => setIsTaskModalOpen(false)} className="absolute top-5 right-5 text-galaxy/40 hover:text-red-500"><X className="w-5 h-5" /></button>
            <h3 className="font-extrabold text-galaxy text-lg text-center mb-6">{editingTaskId ? tr("Edit Tugas", "Edit Task") : tr("Tambah Tugas ke Project", "Add Task to Project")}</h3>
            <form onSubmit={handleSaveTask} className="space-y-5">
              <div>
                <label className="block text-xs font-bold text-galaxy/70 mb-1.5 text-center">{tr("Nama Tugas", "Task Name")}</label>
                <div className="mb-2">
                  <label className="block text-xs font-bold text-galaxy/70 mb-1.5 text-center">{tr("Ditugaskan ke", "Assigned to")}</label>
                  <select
                    value={taskForm.assigneeId}
                    onChange={(e) => setTaskForm({ ...taskForm, assigneeId: e.target.value })}
                    className="w-full bg-white border border-venus/50 rounded-xl px-4 py-3 text-sm focus:ring-2 focus:ring-planetary/50 focus:outline-none appearance-none text-center"
                  >
                    <option value="">{tr("-- belum ditugaskan --", "-- unassigned --")}</option>
                    {[project?.owner, ...(project?.members || []).map((m: any) => m.user)]
                      .filter(Boolean)
                      .filter((u: any, i: number, arr: any[]) => arr.findIndex((x: any) => x?.id === u?.id) === i)
                      .map((u: any) => (
                        <option key={u.id} value={u.id}>{u.name || tr("Anggota", "Member")}</option>
                      ))}
                  </select>
                </div>

                <input type="text" autoFocus required value={taskForm.title} onChange={(e) => setTaskForm({...taskForm, title: e.target.value})} className="w-full bg-white border border-venus/50 rounded-xl px-4 py-3 text-sm focus:ring-2 focus:ring-planetary/50 focus:outline-none text-center font-medium" />
              </div>
              <div className="grid grid-cols-2 gap-4">
                <div>
                  <label className="block text-xs font-bold text-galaxy/70 mb-1.5 text-center">Deadline</label>
                  <input type="date" value={taskForm.dueDate} onChange={(e) => setTaskForm({...taskForm, dueDate: e.target.value})} className="w-full bg-white border border-venus/50 rounded-xl px-4 py-3 text-sm focus:ring-2 focus:ring-planetary/50 focus:outline-none text-galaxy/80 text-center" />
                </div>
                <div>
                  <label className="block text-xs font-bold text-galaxy/70 mb-1.5 text-center">{tr("Kuadran", "Quadrant")}</label>
                  <select value={taskForm.quad} onChange={(e) => setTaskForm({...taskForm, quad: e.target.value})} className="w-full bg-white border border-venus/50 rounded-xl px-4 py-3 text-sm focus:ring-2 focus:ring-planetary/50 focus:outline-none appearance-none text-center font-bold">
                    <option value="Q1">Q1</option><option value="Q2">Q2</option><option value="Q3">Q3</option><option value="Q4">Q4</option>
                  </select>
                </div>
              </div>
              <div className="pt-2"><button type="submit" disabled={isPending} className="w-full bg-planetary text-white py-3.5 rounded-xl font-bold text-sm hover:bg-galaxy transition-colors shadow-md flex items-center justify-center">{isPending ? <Loader2 className="w-5 h-5 mr-2 animate-spin" /> : null} {editingTaskId ? tr("Simpan Perubahan", "Save Changes") : tr("Simpan Tugas", "Save Task")}</button></div>
            </form>
          </div>
        </div>
      )}

      {/* 2. MODAL NOTE (Otomatis Handle Edit/Create) */}
      {isNoteModalOpen && (
        <div className="fixed inset-0 bg-galaxy/50 dark:bg-black/70 backdrop-blur-sm flex items-center justify-center z-[100] p-4">
          <div className="bg-white w-full max-w-md rounded-3xl shadow-2xl overflow-hidden relative pt-10 pb-6 px-8">
            <button onClick={() => setIsNoteModalOpen(false)} className="absolute top-5 right-5 text-galaxy/40 hover:text-red-500"><X className="w-5 h-5" /></button>
            <h3 className="font-extrabold text-galaxy text-lg text-center mb-6">{editingNoteId ? tr("Edit Catatan", "Edit Note") : tr("Tambah Catatan Project", "Add Project Note")}</h3>
            <form onSubmit={handleSaveNote} className="space-y-4">
              <div>
                <label className="block text-xs font-bold text-galaxy/70 mb-1.5">{tr("Judul Catatan", "Note Title")}</label>
                <input type="text" autoFocus required value={noteForm.title} onChange={(e) => setNoteForm({...noteForm, title: e.target.value})} placeholder={tr("Contoh: Hasil Meeting UX", "e.g. UX Meeting Notes")} className="w-full bg-amber-50/30 border border-amber-200/60 rounded-xl px-4 py-3 text-sm focus:ring-2 focus:ring-amber-400/50 focus:outline-none font-medium text-amber-950" />
              </div>
              <div>
                <label className="block text-xs font-bold text-galaxy/70 mb-1.5">{tr("Isi Catatan", "Note Content")}</label>
                <textarea required rows={4} value={noteForm.content} onChange={(e) => setNoteForm({...noteForm, content: e.target.value})} placeholder={tr("Tulis ide atau detail rapat di sini...", "Write ideas or meeting details here...")} className="w-full bg-amber-50/30 border border-amber-200/60 rounded-xl px-4 py-3 text-sm focus:ring-2 focus:ring-amber-400/50 focus:outline-none text-amber-900 resize-none custom-scrollbar" />
              </div>
              <div className="pt-2"><button type="submit" disabled={isPending} className="w-full bg-amber-500 text-white py-3.5 rounded-xl font-bold text-sm hover:bg-amber-600 transition-colors shadow-md flex items-center justify-center">{isPending ? <Loader2 className="w-5 h-5 mr-2 animate-spin" /> : null} {editingNoteId ? tr("Update Catatan", "Update Note") : tr("Simpan Catatan", "Save Note")}</button></div>
            </form>
          </div>
        </div>
      )}

      {/* 3. MODAL ADD MEMBER (BARU) */}
      {isMemberModalOpen && (
        <div className="fixed inset-0 bg-galaxy/50 dark:bg-black/70 backdrop-blur-sm flex items-center justify-center z-[100] p-4">
          <div className="bg-white w-full max-w-sm rounded-3xl shadow-2xl overflow-hidden relative pt-10 pb-6 px-8">
            <button onClick={() => setIsMemberModalOpen(false)} className="absolute top-5 right-5 text-galaxy/40 hover:text-red-500"><X className="w-5 h-5" /></button>
            <h3 className="font-extrabold text-galaxy text-lg text-center mb-2">{tr("Undang Anggota", "Invite Member")}</h3>
            <p className="text-center text-xs text-galaxy/50 mb-6">{tr("Masukkan email temanmu yang sudah terdaftar di LockIn.", "Enter your teammate's email registered on LockIn.")}</p>
            <form onSubmit={handleAddMember} className="space-y-4">
              <div>
                <input type="email" autoFocus required value={memberEmail} onChange={(e) => setMemberEmail(e.target.value)} placeholder={tr("email.teman@contoh.com", "teammate@example.com")} className="w-full bg-white border border-venus/50 rounded-xl px-4 py-3 text-sm focus:ring-2 focus:ring-planetary/50 focus:outline-none text-center font-medium" />
              </div>
              <div>
                <label className="block text-xs font-bold text-galaxy/70 mb-1.5 text-center">{tr("Hak akses", "Access role")}</label>
                <select value={memberRole} onChange={(e) => setMemberRole(e.target.value)} className="w-full bg-white border border-venus/50 rounded-xl px-4 py-3 text-sm focus:ring-2 focus:ring-planetary/50 focus:outline-none text-center font-bold">
                  <option value="EDITOR">{tr("Editor — boleh ubah tugas, catatan, file", "Editor — can edit tasks, notes, files")}</option>
                  <option value="VIEWER">{tr("Viewer — hanya lihat & unduh", "Viewer — view & download only")}</option>
                </select>
              </div>
              <div className="pt-2"><button type="submit" disabled={isPending} className="w-full bg-[#1e3a8a] text-white py-3.5 rounded-xl font-bold text-sm hover:bg-galaxy transition-colors shadow-md flex items-center justify-center">{isPending ? <Loader2 className="w-5 h-5 mr-2 animate-spin" /> : null} {tr("Kirim Undangan", "Send Invitation")}</button></div>
            </form>
          </div>
        </div>
      )}

      {/* 4. MODAL PREVIEW FILE */}
      {previewFile && (() => {
        const daftar: AttachmentRow[] = project?.attachments || [];
        const i = daftar.findIndex((f) => f.id === previewFile.id);
        return (
          <FilePreviewModal
            file={previewFile}
            tr={tr}
            posisi={i >= 0 ? `${i + 1} / ${daftar.length}` : undefined}
            onClose={() => setPreviewFile(null)}
            onPrev={i > 0 ? () => setPreviewFile(daftar[i - 1]) : undefined}
            onNext={i >= 0 && i < daftar.length - 1 ? () => setPreviewFile(daftar[i + 1]) : undefined}
          />
        );
      })()}

    </div>
  );
}