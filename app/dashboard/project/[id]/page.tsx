"use client";

import { useState, useEffect, useTransition, useRef, useCallback, useMemo } from "react";
import { useParams, useRouter } from "next/navigation";
import Link from "next/link";
import {
  ArrowLeft,
  Plus,
  CheckCircle2,
  Trash2,
  Edit,
  Loader2,
  X,
  Users,
  StickyNote,
  CheckSquare,
  ImagePlus,
  Cloud,
  ExternalLink,
  UploadCloud,
  Share2,
  FileSpreadsheet,
  FileText,
  Presentation,
  HardDrive,
  Link2,
  LayoutDashboard,
  Columns3,
  Table2,
  GanttChart,
  Wallet,
  Zap,
  Copy,
  Check,
  Globe,
  RefreshCw,
  AlertCircle,
  Mail,
  Activity,
  Radio,
  Save,
} from "lucide-react";
import {
  getProjectById,
  addMemberToProject,
  updateMemberRole,
  removeMember,
  leaveProject,
  updateProjectMeta,
  createProjectInvite,
  toggleProjectSharePortal,
  createProjectRule,
  toggleProjectRule,
  deleteProjectRule,
  getProjectActivity,
} from "@/app/actions/project";
import { createTask, toggleTaskStatus, deleteTask, editTask } from "@/app/actions/task";
import { createNote, deleteNote, editNote } from "@/app/actions/note";
import { deleteAttachment } from "@/app/actions/attachment";
import { addFinance, deleteFinance, getProjectProfitability } from "@/app/actions/finance";
import { useAppPrefs } from "@/components/AppPreferencesProvider";
import TaskDetailDrawer, {
  type PMTask,
  type PMMember,
  type PMStage,
  type PMMilestone,
  type WorkflowState,
  normalizeTaskWorkflow,
  getWorkflowLabel,
  getWorkflowBadgeClass,
  getQuadrantBadgeClass,
} from "@/components/TaskDetailDrawer";
import ProjectKanbanBoard from "@/components/ProjectKanbanBoard";
import ProjectTableView from "@/components/ProjectTableView";
import ProjectTimelineView from "@/components/ProjectTimelineView";

const formatFileSize = (bytes: number) =>
  bytes < 1024 * 1024
    ? `${Math.max(1, Math.round(bytes / 1024))} KB`
    : `${(bytes / (1024 * 1024)).toFixed(1)} MB`;

type TabKey = "overview" | "kanban" | "table" | "timeline" | "finance" | "rules";

type AttachmentRow = {
  id: string;
  name: string;
  storedName: string;
  size: number;
  projectId: string;
  createdAt: string | Date;
  uploader?: { id?: string; name: string | null; avatar?: string | null } | null;
};

type WorkspaceLinkRow = {
  id: string;
  projectId: string;
  kind: "DRIVE" | "DOCS" | "SHEETS" | "SLIDES" | string;
  driveFileId: string;
  name: string;
  mimeType: string;
  webViewLink: string;
  previewUrl: string;
  iconUrl?: string | null;
  sizeBytes: number;
  isSharedAnyone: boolean;
  createdAt: string | Date;
  addedBy?: { id: string; name: string | null; avatar?: string | null } | null;
};

type ProjectNoteRow = {
  id: string;
  title: string;
  content: string | null;
  createdAt: string | Date;
};

type ProjectMemberRow = {
  id: string;
  role: string;
  user: {
    id: string;
    name: string | null;
    email: string;
    avatar?: string | null;
  };
};

type ProjectInviteRow = {
  id: string;
  email: string;
  role: string;
  token: string;
  status: string;
  expiresAt: string | Date;
  createdAt: string | Date;
  invitedBy?: { id: string; name: string | null } | null;
};

type ProjectRuleRow = {
  id: string;
  name: string;
  triggerType: string;
  actionType: string;
  configJson: string | null;
  enabled: boolean;
  createdAt: string | Date;
};

type ActivityLogRow = {
  id: string;
  action: string;
  detail: string;
  createdAt: string | Date;
  taskId?: string | null;
  user?: { id: string; name: string | null; avatar?: string | null } | null;
};

type ProjectDetailData = {
  id: string;
  name: string;
  description?: string | null;
  status?: string;
  color?: string;
  budgetAmount: number;
  hourlyRate: number;
  shareEnabled: boolean;
  shareToken: string | null;
  myRole: string;
  totalLoggedSec?: number;
  owner: {
    id: string;
    name: string | null;
    email: string;
    avatar?: string | null;
  };
  members: ProjectMemberRow[];
  tasks: PMTask[];
  stages: PMStage[];
  milestones: PMMilestone[];
  rules: ProjectRuleRow[];
  invites: ProjectInviteRow[];
  activityLogs: ActivityLogRow[];
  notes: ProjectNoteRow[];
  attachments: AttachmentRow[];
  workspaceLinks: WorkspaceLinkRow[];
};

type ProfitabilityData = {
  projectId: string;
  projectName: string;
  budgetAmount: number;
  hourlyRate: number;
  totalIncome: number;
  totalExpense: number;
  netCashflow: number;
  totalDurationSec: number;
  loggedHours: number;
  laborCost: number;
  budgetRemaining: number;
  netProfit: number;
  recentItems: Array<{
    id: string;
    type: string;
    amount: number;
    description: string | null;
    date: string | Date;
    user?: { id: string; name: string | null } | null;
  }>;
};

type GoogleTokenState = {
  configured: boolean;
  connected: boolean;
  email: string | null;
  pickerApiKey: string;
  clientId: string;
};

const IMAGE_EXT = ["png", "jpg", "jpeg", "webp", "gif"];
const FRAME_EXT = ["pdf", "txt", "csv", "md"];

const ALLOWED_UPLOAD_EXT = [
  ".pdf", ".png", ".jpg", ".jpeg", ".webp", ".gif",
  ".txt", ".csv", ".md",
  ".docx", ".xlsx", ".pptx",
  ".zip",
];
const MAX_UPLOAD_BYTES = 10 * 1024 * 1024;

const extOf = (name: string) => (name.split(".").pop() || "").toLowerCase();
const fileUrl = (file: AttachmentRow) => `/api/file/${file.projectId}/${file.storedName}`;

const MEETING_MARKER_GLOBAL_RE = /<!--\s*lockin-meeting:[a-zA-Z0-9_-]+\s*-->/g;
const MEETING_MARKER_CAPTURE_RE = /<!--\s*lockin-meeting:([a-zA-Z0-9_-]+)\s*-->/;
const NOTE_IMG_MD_RE = /!\[[^\]]*\]\((\/api\/file\/[^)\s]+|data:image\/[^)\s]+)\)/g;

function extractMeetingMarkerId(content: string): string | null {
  const m = String(content || "").match(MEETING_MARKER_CAPTURE_RE);
  return m ? m[1] : null;
}

function stripMeetingMarker(content: string): string {
  return String(content || "")
    .replace(MEETING_MARKER_GLOBAL_RE, "")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}

function splitProjectNoteContent(rawContent: string): { text: string; images: string[] } {
  const stripped = stripMeetingMarker(rawContent || "");
  const images: string[] = [];
  const withoutImgs = stripped.replace(NOTE_IMG_MD_RE, (_m, url: string) => {
    images.push(url);
    return "";
  });
  const text = withoutImgs
    .split(/\r?\n/)
    .map((l) => l.trimEnd())
    .join("\n")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
  return { text, images };
}

function renderProjectNoteContent(content: string, altText: string) {
  const lines = stripMeetingMarker(content).split(/\r?\n/);
  return lines.map((line, idx) => {
    const trimmed = line.trim();
    const imgMatch = trimmed.match(/^!\[[^\]]*\]\(([^)]+)\)$/);
    if (imgMatch) {
      const src = imgMatch[1];
      if (src.startsWith("data:image/") || src.startsWith("/api/file/")) {
        return (
          // eslint-disable-next-line @next/next/no-img-element
          <img
            key={idx}
            src={src}
            alt={altText}
            className="rounded-xl border border-amber-200 dark:border-amber-800/50 max-h-52 my-2 object-cover"
          />
        );
      }
    }
    if (!trimmed) return <div key={idx} className="h-1" />;
    return (
      <p
        key={idx}
        className="text-xs text-amber-900/75 dark:text-amber-100/80 whitespace-pre-wrap leading-relaxed"
      >
        {line}
      </p>
    );
  });
}

function FilePreviewModal({
  file,
  onClose,
  onPrev,
  onNext,
  posisi,
  tr,
}: {
  file: AttachmentRow;
  onClose: () => void;
  onPrev?: () => void;
  onNext?: () => void;
  posisi?: string;
  tr: (a: string, b: string) => string;
}) {
  const ext = extOf(file.name);
  const url = fileUrl(file);

  return (
    <div
      className="fixed inset-0 bg-galaxy/60 dark:bg-black/75 backdrop-blur-sm flex items-center justify-center z-[110] p-4"
      onClick={onClose}
      role="dialog"
      aria-modal="true"
      aria-label={file.name}
    >
      <div
        className="bg-white dark:bg-[#111827] border border-venus/40 dark:border-slate-700 w-full max-w-4xl rounded-3xl shadow-2xl overflow-hidden"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-center justify-between gap-4 px-6 py-4 border-b border-venus/40 dark:border-slate-800">
          <div className="flex items-center gap-2 shrink-0">
            <button
              type="button"
              onClick={onPrev}
              disabled={!onPrev}
              aria-label={tr("File sebelumnya", "Previous file")}
              className="w-8 h-8 rounded-lg border border-venus/50 dark:border-slate-700 text-galaxy/60 dark:text-slate-300 disabled:opacity-30 hover:border-planetary hover:text-planetary dark:hover:border-blue-400 dark:hover:text-blue-400 cursor-pointer"
              title={tr("File sebelumnya", "Previous file")}
            >
              ‹
            </button>
            <button
              type="button"
              onClick={onNext}
              disabled={!onNext}
              aria-label={tr("File berikutnya", "Next file")}
              className="w-8 h-8 rounded-lg border border-venus/50 dark:border-slate-700 text-galaxy/60 dark:text-slate-300 disabled:opacity-30 hover:border-planetary hover:text-planetary dark:hover:border-blue-400 dark:hover:text-blue-400 cursor-pointer"
              title={tr("File berikutnya", "Next file")}
            >
              ›
            </button>
          </div>
          <div className="min-w-0 flex-1">
            <p className="font-extrabold text-galaxy dark:text-slate-100 text-sm truncate">
              {file.name}
            </p>
            <p className="text-[10px] font-bold text-galaxy/50 dark:text-slate-400 uppercase tracking-wider mt-0.5">
              {formatFileSize(file.size)} · {file.uploader?.name || tr("Anggota", "Member")}
              {posisi ? " · " + posisi : ""}
            </p>
          </div>
          <div className="flex items-center gap-4 shrink-0">
            <a
              href={url}
              download={file.name}
              className="text-xs font-extrabold text-planetary dark:text-blue-400 hover:underline"
            >
              {tr("Unduh", "Download")}
            </a>
            <button
              type="button"
              onClick={onClose}
              aria-label={tr("Tutup preview", "Close preview")}
              className="text-galaxy/40 dark:text-slate-400 hover:text-red-500 transition-colors cursor-pointer"
            >
              <X className="w-5 h-5" />
            </button>
          </div>
        </div>

        <div className="p-4 bg-[#F8F9FB] dark:bg-slate-950 max-h-[78vh] overflow-auto">
          {IMAGE_EXT.includes(ext) ? (
            // eslint-disable-next-line @next/next/no-img-element
            <img
              src={url}
              alt={file.name}
              className="max-h-[68vh] w-auto mx-auto rounded-xl shadow-sm"
            />
          ) : FRAME_EXT.includes(ext) ? (
            <iframe
              src={url}
              title={file.name}
              className="w-full h-[68vh] rounded-xl border border-venus/50 dark:border-slate-800 bg-white"
            />
          ) : (
            <div className="py-16 text-center">
              <p className="text-sm font-bold text-galaxy/60 dark:text-slate-300">
                {tr(
                  `File .${ext} tidak bisa dipreview di browser.`,
                  `Cannot preview .${ext} file in browser.`
                )}
              </p>
              <p className="text-xs text-galaxy/40 dark:text-slate-500 mt-1">
                {tr(
                  "Unduh dulu, buka pakai aplikasi Office / unzip.",
                  "Download first, then open with Office / archive tool."
                )}
              </p>
              <a
                href={url}
                download={file.name}
                className="inline-block mt-5 bg-planetary dark:bg-blue-600 text-white px-6 py-2.5 rounded-xl font-bold text-sm hover:bg-galaxy dark:hover:bg-blue-500 transition-colors"
              >
                {tr("Unduh file", "Download file")}
              </a>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}

function WorkspacePreviewModal({
  item,
  onClose,
  tr,
}: {
  item: WorkspaceLinkRow;
  onClose: () => void;
  tr: (a: string, b: string) => string;
}) {
  const kindLabel =
    item.kind === "DOCS"
      ? "Google Docs"
      : item.kind === "SHEETS"
        ? "Google Sheets"
        : item.kind === "SLIDES"
          ? "Google Slides"
          : "Google Drive";

  return (
    <div
      className="fixed inset-0 bg-galaxy/60 dark:bg-black/75 backdrop-blur-sm flex items-center justify-center z-[110] p-4"
      onClick={onClose}
      role="dialog"
      aria-modal="true"
      aria-label={item.name}
    >
      <div
        className="bg-white dark:bg-slate-900 w-full max-w-5xl rounded-3xl shadow-2xl overflow-hidden border border-venus/40 dark:border-slate-700"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-center justify-between gap-4 px-6 py-4 border-b border-venus/40 dark:border-slate-800">
          <div className="min-w-0 flex-1">
            <p className="font-extrabold text-galaxy dark:text-slate-100 text-sm truncate">
              {item.name}
            </p>
            <p className="text-[10px] font-bold text-galaxy/50 dark:text-slate-400 uppercase tracking-wider mt-0.5">
              {kindLabel}
              {item.sizeBytes > 0 ? ` · ${formatFileSize(item.sizeBytes)}` : ""}
              {item.addedBy?.name ? ` · ${item.addedBy.name}` : ""}
            </p>
          </div>
          <div className="flex items-center gap-3 shrink-0">
            <a
              href={item.webViewLink}
              target="_blank"
              rel="noopener noreferrer"
              className="inline-flex items-center gap-1.5 rounded-xl bg-[#2e42a5] dark:bg-blue-600 text-white px-3.5 py-2 text-xs font-bold hover:bg-blue-800 dark:hover:bg-blue-500 transition-colors"
            >
              <ExternalLink className="w-3.5 h-3.5" />
              {tr("Buka di Google", "Open in Google")}
            </a>
            <button
              type="button"
              onClick={onClose}
              aria-label={tr("Tutup preview", "Close preview")}
              className="text-galaxy/40 dark:text-slate-400 hover:text-red-500 transition-colors cursor-pointer"
            >
              <X className="w-5 h-5" />
            </button>
          </div>
        </div>
        <div className="p-4 bg-[#F8F9FB] dark:bg-slate-950">
          <iframe
            src={item.previewUrl}
            title={item.name}
            className="w-full h-[70vh] rounded-xl border border-venus/50 dark:border-slate-800 bg-white"
            allow="autoplay"
          />
          <p className="text-[11px] text-galaxy/50 dark:text-slate-400 mt-2.5 text-center">
            {tr(
              "Preview dimuat langsung dari server Google. Jika layar meminta izin akses, klik 'Buka di Google' atau bagikan file sebagai Viewer.",
              "Preview loads directly from Google servers. If access is required, click 'Open in Google' or share the file as Viewer."
            )}
          </p>
        </div>
      </div>
    </div>
  );
}

export default function ProjectDetail() {
  const { lang } = useAppPrefs();
  const tr = useCallback(
    (idText: string, enText: string) => (lang === "en" ? enText : idText),
    [lang]
  );
  const locale = lang === "en" ? "en-US" : "id-ID";
  const params = useParams();
  const router = useRouter();
  const projectId = params.id as string;

  const [project, setProject] = useState<ProjectDetailData | null>(null);
  const [isLoading, setIsLoading] = useState(true);
  const [loadError, setLoadError] = useState("");
  const [isPending, startTransition] = useTransition();

  // Active View Tab
  const [activeTab, setActiveTab] = useState<TabKey>("overview");
  const [selectedTaskId, setSelectedTaskId] = useState<string | null>(null);

  // Realtime SSE indicator
  const [sseConnected, setSseConnected] = useState(false);

  // STATE MODAL LOKAL
  const [isTaskModalOpen, setIsTaskModalOpen] = useState(false);
  const [isNoteModalOpen, setIsNoteModalOpen] = useState(false);
  const [isMemberModalOpen, setIsMemberModalOpen] = useState(false);

  // STATE EDIT ID
  const [editingTaskId, setEditingTaskId] = useState<string | null>(null);
  const [editingNoteId, setEditingNoteId] = useState<string | null>(null);

  // STATE FORM
  const [taskForm, setTaskForm] = useState<{
    title: string;
    quad: string;
    dueDate: string;
    assigneeId: string;
    workflowState: WorkflowState;
  }>({
    title: "",
    quad: "Q1",
    dueDate: "",
    assigneeId: "",
    workflowState: "TODO",
  });
  const [noteForm, setNoteForm] = useState({ title: "", content: "" });
  const [noteImages, setNoteImages] = useState<string[]>([]);
  const [noteMeetingId, setNoteMeetingId] = useState<string | null>(null);
  const [isUploadingNoteImg, setIsUploadingNoteImg] = useState(false);
  const noteImgInputRef = useRef<HTMLInputElement | null>(null);

  // MEMBER & INVITE MODAL STATE (PM-08)
  const [memberEmail, setMemberEmail] = useState("");
  const [memberRole, setMemberRole] = useState("EDITOR");
  const [inviteMode, setInviteMode] = useState<"invite_link" | "direct">("invite_link");
  const [memberModalError, setMemberModalError] = useState("");
  const [createdInviteInfo, setCreatedInviteInfo] = useState<{
    email: string;
    inviteUrl: string;
    apiUrl: string;
  } | null>(null);
  const [copiedKey, setCopiedKey] = useState<string | null>(null);
  const [portalBusy, setPortalBusy] = useState(false);
  const [portalError, setPortalError] = useState("");

  // STATE FILE UPLOAD & GOOGLE WORKSPACE (Split localUploading vs driveUploading)
  const [localUploading, setLocalUploading] = useState(false);
  const [driveUploading, setDriveUploading] = useState(false);
  const [uploadError, setUploadError] = useState("");
  const [uploadProgress, setUploadProgress] = useState(0);
  const [uploadLabel, setUploadLabel] = useState("");
  const [isDragging, setIsDragging] = useState(false);
  const [previewFile, setPreviewFile] = useState<AttachmentRow | null>(null);
  const [previewWorkspace, setPreviewWorkspace] = useState<WorkspaceLinkRow | null>(null);
  const [googleStatus, setGoogleStatus] = useState<GoogleTokenState | null>(null);
  const [workspaceBusy, setWorkspaceBusy] = useState<string | null>(null);
  const [workspaceError, setWorkspaceError] = useState("");
  const [isLinkModalOpen, setIsLinkModalOpen] = useState(false);
  const [linkModalError, setLinkModalError] = useState("");
  const [linkForm, setLinkForm] = useState({ url: "", name: "" });
  const [isCreateDocOpen, setIsCreateDocOpen] = useState(false);
  const [createDocError, setCreateDocError] = useState("");
  const [newDocForm, setNewDocForm] = useState<{
    docType: "DOCS" | "SHEETS" | "SLIDES";
    title: string;
  }>({
    docType: "DOCS",
    title: "",
  });

  // Up to Drive confirmation modal with keepLocal option
  const [promoteConfirmFile, setPromoteConfirmFile] = useState<AttachmentRow | null>(null);
  const [promoteKeepLocal, setPromoteKeepLocal] = useState(true);

  // FINANCE & PROFITABILITY (PM-07)
  const [profitability, setProfitability] = useState<ProfitabilityData | null>(null);
  const [profitLoading, setProfitLoading] = useState(false);
  const [budgetInput, setBudgetInput] = useState("0");
  const [hourlyRateInput, setHourlyRateInput] = useState("0");
  const [savingBudget, setSavingBudget] = useState(false);
  const [budgetMsg, setBudgetMsg] = useState("");
  const [uangForm, setUangForm] = useState({ type: "OUT", amount: "", description: "" });
  const [financeBusy, setFinanceBusy] = useState(false);

  // RULES & ACTIVITY (PM-03, PM-09)
  const [ruleForm, setRuleForm] = useState({
    name: "",
    triggerType: "TASK_CREATED",
    actionType: "SET_QUADRANT_Q1",
  });
  const [ruleBusy, setRuleBusy] = useState(false);
  const [ruleError, setRuleError] = useState("");
  const [activityRefreshing, setActivityRefreshing] = useState(false);

  const fetchProfitability = useCallback(async () => {
    setProfitLoading(true);
    try {
      const data = (await getProjectProfitability(projectId)) as ProfitabilityData;
      setProfitability(data);
      setBudgetInput(String(data.budgetAmount ?? 0));
      setHourlyRateInput(String(data.hourlyRate ?? 0));
    } catch {
      // Keep existing state if transient error
    } finally {
      setProfitLoading(false);
    }
  }, [projectId]);

  const fetchProjectDetail = useCallback(
    async (showLoader = true) => {
      if (showLoader) {
        setIsLoading(true);
        setLoadError("");
      }
      try {
        const data = (await getProjectById(projectId)) as ProjectDetailData | null;
        if (!data) {
          router.push("/dashboard/project");
          return;
        }
        setProject(data);
        setLoadError("");
      } catch (err) {
        setLoadError(
          err instanceof Error
            ? err.message
            : tr("Gagal memuat detail project. Coba lagi.", "Failed to load project details. Please retry.")
        );
      } finally {
        setIsLoading(false);
      }
    },
    [projectId, router, tr]
  );

  const fetchGoogleStatus = useCallback(async () => {
    try {
      const res = await fetch("/api/google/token", { cache: "no-store" });
      if (res.ok) {
        const data = (await res.json()) as GoogleTokenState;
        setGoogleStatus(data);
        return data;
      }
    } catch {
      // Ignore offline check failures
    }
    return null;
  }, []);

  useEffect(() => {
    let cancelled = false;
    const loadInitial = async () => {
      try {
        const [projData, profData, googleRes] = await Promise.all([
          getProjectById(projectId),
          getProjectProfitability(projectId).catch(() => null),
          fetch("/api/google/token", { cache: "no-store" })
            .then((r) => (r.ok ? (r.json() as Promise<GoogleTokenState>) : null))
            .catch(() => null),
        ]);
        if (cancelled) return;
        if (googleRes) {
          setGoogleStatus(googleRes);
        }
        if (!projData) {
          router.push("/dashboard/project");
          return;
        }
        setProject(projData as ProjectDetailData);
        setLoadError("");
        if (profData) {
          const p = profData as ProfitabilityData;
          setProfitability(p);
          setBudgetInput(String(p.budgetAmount ?? 0));
          setHourlyRateInput(String(p.hourlyRate ?? 0));
        }
      } catch (err) {
        if (!cancelled) {
          setLoadError(
            err instanceof Error
              ? err.message
              : tr(
                  "Gagal memuat detail project. Coba lagi.",
                  "Failed to load project details. Please retry."
                )
          );
        }
      } finally {
        if (!cancelled) setIsLoading(false);
      }
    };
    void loadInitial();
    return () => {
      cancelled = true;
    };
  }, [projectId, router, tr]);

  // Realtime SSE Sync (PM-10)
  useEffect(() => {
    if (!projectId) return;
    let es: EventSource | null = null;
    let reconnectTimer: ReturnType<typeof setTimeout> | null = null;
    let disposed = false;

    const connect = () => {
      if (disposed) return;
      es = new EventSource(`/api/projects/${encodeURIComponent(projectId)}/stream`);

      es.addEventListener("ready", () => {
        if (!disposed) setSseConnected(true);
      });

      es.addEventListener("update", () => {
        if (!disposed) {
          void fetchProjectDetail(false);
          void fetchProfitability();
        }
      });

      es.addEventListener("reconnect", () => {
        es?.close();
        if (!disposed) {
          setSseConnected(false);
          reconnectTimer = setTimeout(connect, 1500);
        }
      });

      es.onerror = () => {
        if (!disposed) setSseConnected(false);
      };
    };

    connect();

    return () => {
      disposed = true;
      setSseConnected(false);
      if (reconnectTimer) clearTimeout(reconnectTimer);
      es?.close();
    };
  }, [projectId, fetchProjectDetail, fetchProfitability]);

  // Global Escape key dismissal for page modals
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key !== "Escape") return;
      if (promoteConfirmFile) {
        setPromoteConfirmFile(null);
      } else if (previewFile) {
        setPreviewFile(null);
      } else if (previewWorkspace) {
        setPreviewWorkspace(null);
      } else if (isLinkModalOpen) {
        setIsLinkModalOpen(false);
      } else if (isCreateDocOpen) {
        setIsCreateDocOpen(false);
      } else if (isTaskModalOpen) {
        setIsTaskModalOpen(false);
      } else if (isNoteModalOpen) {
        setIsNoteModalOpen(false);
      } else if (isMemberModalOpen) {
        setIsMemberModalOpen(false);
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [
    promoteConfirmFile,
    previewFile,
    previewWorkspace,
    isLinkModalOpen,
    isCreateDocOpen,
    isTaskModalOpen,
    isNoteModalOpen,
    isMemberModalOpen,
  ]);

  const allMembers: PMMember[] = useMemo(() => {
    if (!project) return [];
    const list: PMMember[] = [
      {
        id: project.owner.id,
        name: project.owner.name,
        email: project.owner.email,
        avatar: project.owner.avatar ?? null,
        role: "OWNER",
      },
      ...project.members.map((m) => ({
        id: m.user.id,
        name: m.user.name,
        email: m.user.email,
        avatar: m.user.avatar ?? null,
        role: m.role,
      })),
    ];
    const uniq = new Map<string, PMMember>();
    for (const u of list) uniq.set(u.id, u);
    return [...uniq.values()];
  }, [project]);

  const selectedTask = useMemo(
    () => project?.tasks.find((t) => t.id === selectedTaskId) ?? null,
    [project, selectedTaskId]
  );

  const copyToClipboard = async (text: string, key: string) => {
    try {
      const full = text.startsWith("http")
        ? text
        : `${window.location.origin}${text}`;
      await navigator.clipboard.writeText(full);
      setCopiedKey(key);
      setTimeout(() => setCopiedKey((prev) => (prev === key ? null : prev)), 2000);
    } catch {
      // Fallback ignored
    }
  };

  // ================= HANDLER KEUANGAN & BUDGET =================
  const handleSaveBudgetMeta = async (e: React.FormEvent) => {
    e.preventDefault();
    setSavingBudget(true);
    setBudgetMsg("");
    try {
      const budgetAmount = Math.max(0, Math.round(Number(budgetInput) || 0));
      const hourlyRate = Math.max(0, Math.round(Number(hourlyRateInput) || 0));
      await updateProjectMeta(projectId, { budgetAmount, hourlyRate });
      await Promise.all([fetchProjectDetail(false), fetchProfitability()]);
      setBudgetMsg(tr("Anggaran & tarif berhasil diperbarui.", "Budget & hourly rate updated."));
    } catch (err) {
      setBudgetMsg(
        err instanceof Error
          ? err.message
          : tr("Gagal memperbarui anggaran.", "Failed updating budget.")
      );
    } finally {
      setSavingBudget(false);
    }
  };

  const simpanUang = async () => {
    const nominal = Number(String(uangForm.amount).replace(/\D/g, ""));
    if (!nominal) {
      setBudgetMsg(tr("Nominal belum diisi.", "Please enter an amount."));
      return;
    }
    setFinanceBusy(true);
    setBudgetMsg("");
    try {
      const hari = new Date().toISOString().slice(0, 10);
      const res = await addFinance(
        uangForm.type,
        nominal,
        uangForm.description || "-",
        hari,
        projectId
      );
      if (res && "error" in res && res.error) {
        setBudgetMsg(String(res.error));
        return;
      }
      setUangForm({ type: "OUT", amount: "", description: "" });
      await fetchProfitability();
    } finally {
      setFinanceBusy(false);
    }
  };

  const hapusUang = async (id: string) => {
    if (!confirm(tr("Hapus catatan keuangan ini?", "Delete this finance entry?"))) return;
    setFinanceBusy(true);
    try {
      await deleteFinance(id);
      await fetchProfitability();
    } finally {
      setFinanceBusy(false);
    }
  };

  // ================= HANDLER TASKS =================
  const handleToggleTask = (taskId: string, currentStatus: string) => {
    startTransition(async () => {
      await toggleTaskStatus(taskId, currentStatus);
      await fetchProjectDetail(false);
    });
  };

  const handleDeleteTask = (taskId: string) => {
    if (confirm(tr("Hapus tugas ini?", "Delete this task?"))) {
      startTransition(async () => {
        await deleteTask(taskId);
        if (selectedTaskId === taskId) setSelectedTaskId(null);
        await fetchProjectDetail(false);
      });
    }
  };

  const openTaskModal = (
    task: PMTask | null = null,
    defaultWf: WorkflowState = "TODO"
  ) => {
    if (task) {
      setEditingTaskId(task.id);
      const dateStr = task.dueDate
        ? new Date(task.dueDate).toISOString().split("T")[0]
        : "";
      setTaskForm({
        title: task.title,
        quad: task.quadrant,
        dueDate: dateStr,
        assigneeId: task.assigneeId || "",
        workflowState: normalizeTaskWorkflow(task),
      });
    } else {
      setEditingTaskId(null);
      setTaskForm({
        title: "",
        quad: "Q1",
        dueDate: "",
        assigneeId: "",
        workflowState: defaultWf,
      });
    }
    setIsTaskModalOpen(true);
  };

  const handleSaveTask = (e: React.FormEvent) => {
    e.preventDefault();
    if (!taskForm.title.trim()) return;

    startTransition(async () => {
      if (editingTaskId) {
        await editTask(
          editingTaskId,
          taskForm.title,
          taskForm.quad,
          taskForm.dueDate,
          projectId,
          "TASK",
          undefined,
          undefined,
          taskForm.assigneeId,
          { workflowState: taskForm.workflowState }
        );
      } else {
        await createTask(
          taskForm.title,
          taskForm.quad,
          taskForm.dueDate,
          projectId,
          "TASK",
          undefined,
          undefined,
          taskForm.assigneeId,
          { workflowState: taskForm.workflowState }
        );
      }
      await fetchProjectDetail(false);
      setIsTaskModalOpen(false);
    });
  };

  // ================= HANDLER NOTES =================
  const handleDeleteNote = (noteId: string) => {
    if (confirm(tr("Hapus catatan ini?", "Delete this note?"))) {
      startTransition(async () => {
        await deleteNote(noteId);
        await fetchProjectDetail(false);
      });
    }
  };

  const openNoteModal = (note: ProjectNoteRow | null = null) => {
    if (note) {
      const mid = extractMeetingMarkerId(note.content || "");
      const { text, images } = splitProjectNoteContent(note.content || "");
      setEditingNoteId(note.id);
      setNoteMeetingId(mid);
      setNoteImages(images);
      setNoteForm({ title: note.title, content: text });
    } else {
      setEditingNoteId(null);
      setNoteMeetingId(null);
      setNoteImages([]);
      setNoteForm({ title: "", content: "" });
    }
    setIsNoteModalOpen(true);
  };

  const handleUploadNoteImage = async (file?: File | null) => {
    if (!file) return;
    if (!file.type.startsWith("image/")) {
      alert(
        tr(
          "Pilih file gambar yang valid (PNG, JPG, WebP).",
          "Please select a valid image file (PNG, JPG, WebP)."
        )
      );
      return;
    }
    setIsUploadingNoteImg(true);
    try {
      const bmp = await createImageBitmap(file);
      const maxDim = 900;
      const scale = Math.min(1, maxDim / Math.max(bmp.width, bmp.height));
      const canvas = document.createElement("canvas");
      canvas.width = Math.max(1, Math.round(bmp.width * scale));
      canvas.height = Math.max(1, Math.round(bmp.height * scale));
      canvas.getContext("2d")!.drawImage(bmp, 0, 0, canvas.width, canvas.height);
      bmp.close?.();
      const blob = await new Promise<Blob | null>((ok) =>
        canvas.toBlob(ok, "image/jpeg", 0.85)
      );
      if (!blob) {
        alert(tr("Gagal memproses gambar.", "Failed to process image."));
        return;
      }
      const res = await fetch("/api/notes/img", {
        method: "POST",
        headers: { "Content-Type": "image/jpeg" },
        body: blob,
      });
      const json = (await res.json().catch(() => ({}))) as {
        url?: string;
        error?: string;
      };
      if (!res.ok || !json.url) {
        alert(json.error || tr("Gagal mengunggah gambar.", "Failed to upload image."));
        return;
      }
      setNoteImages((prev) => [...prev, String(json.url)]);
    } catch {
      alert(tr("Gagal mengunggah gambar.", "Failed to upload image."));
    } finally {
      setIsUploadingNoteImg(false);
    }
  };

  const handleSaveNote = (e: React.FormEvent) => {
    e.preventDefault();
    if (!noteForm.title.trim()) return;
    if (!noteForm.content.trim() && noteImages.length === 0) return;

    const cleanText = stripMeetingMarker(noteForm.content);
    const imagesMd = noteImages.map((u) => `![image](${u})`).join("\n");
    const body = [cleanText, imagesMd].filter(Boolean).join("\n\n");
    const finalContent =
      editingNoteId && noteMeetingId
        ? `${body}${body ? "\n\n" : ""}<!-- lockin-meeting:${noteMeetingId} -->`
        : body;

    startTransition(async () => {
      if (editingNoteId) {
        await editNote(editingNoteId, noteForm.title, finalContent);
      } else {
        await createNote(noteForm.title, finalContent, projectId);
      }
      await fetchProjectDetail(false);
      setIsNoteModalOpen(false);
    });
  };

  // ================= HANDLER MEMBERS, INVITES & CLIENT PORTAL (PM-08) =================
  const handleAddMemberOrInvite = (e: React.FormEvent) => {
    e.preventDefault();
    if (!memberEmail.trim()) return;
    setMemberModalError("");
    setCreatedInviteInfo(null);

    startTransition(async () => {
      if (inviteMode === "invite_link") {
        const result = await createProjectInvite(projectId, memberEmail, memberRole);
        if ("error" in result && result.error) {
          setMemberModalError(result.error);
          return;
        }
        if ("inviteUrl" in result && result.inviteUrl) {
          setCreatedInviteInfo({
            email: memberEmail.trim(),
            inviteUrl: result.inviteUrl,
            apiUrl: result.apiUrl,
          });
          setMemberEmail("");
          await fetchProjectDetail(false);
        }
      } else {
        const result = await addMemberToProject(projectId, memberEmail, memberRole);
        if (result.error) {
          setMemberModalError(result.error);
        } else {
          await fetchProjectDetail(false);
          setIsMemberModalOpen(false);
          setMemberEmail("");
          setMemberRole("EDITOR");
        }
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
    if (!confirm(tr(`Keluarkan ${name} dari project ini?`, `Remove ${name} from this project?`)))
      return;
    startTransition(async () => {
      const result = await removeMember(projectId, memberId);
      if (result?.error) alert(result.error);
      await fetchProjectDetail(false);
    });
  };

  const handleLeaveProject = () => {
    if (
      !confirm(
        tr(
          "Keluar dari project ini? Kamu tidak akan bisa membukanya lagi kecuali diundang ulang.",
          "Leave this project? You will not be able to open it again unless re-invited."
        )
      )
    )
      return;
    startTransition(async () => {
      const result = await leaveProject(projectId);
      if (result?.error) {
        alert(result.error);
        return;
      }
      router.push("/dashboard/project");
    });
  };

  const handleToggleSharePortal = async () => {
    if (!project) return;
    setPortalBusy(true);
    setPortalError("");
    try {
      await toggleProjectSharePortal(projectId, !project.shareEnabled);
      await fetchProjectDetail(false);
    } catch (err) {
      setPortalError(
        err instanceof Error
          ? err.message
          : tr("Gagal mengubah status portal klien.", "Failed toggling client portal.")
      );
    } finally {
      setPortalBusy(false);
    }
  };

  // ================= HANDLER RULES & ACTIVITY (PM-03, PM-09) =================
  const handleCreateRule = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!ruleForm.name.trim()) return;
    setRuleBusy(true);
    setRuleError("");
    try {
      await createProjectRule(projectId, {
        name: ruleForm.name.trim(),
        triggerType: ruleForm.triggerType,
        actionType: ruleForm.actionType,
      });
      setRuleForm((prev) => ({ ...prev, name: "" }));
      await fetchProjectDetail(false);
    } catch (err) {
      setRuleError(
        err instanceof Error
          ? err.message
          : tr("Gagal membuat aturan.", "Failed creating rule.")
      );
    } finally {
      setRuleBusy(false);
    }
  };

  const handleToggleRule = async (ruleId: string) => {
    setRuleBusy(true);
    setRuleError("");
    try {
      await toggleProjectRule(ruleId);
      await fetchProjectDetail(false);
    } catch (err) {
      setRuleError(
        err instanceof Error
          ? err.message
          : tr("Gagal memperbarui aturan.", "Failed toggling rule.")
      );
    } finally {
      setRuleBusy(false);
    }
  };

  const handleDeleteRule = async (ruleId: string) => {
    if (!confirm(tr("Hapus aturan otomasi ini?", "Delete this automation rule?"))) return;
    setRuleBusy(true);
    setRuleError("");
    try {
      await deleteProjectRule(ruleId);
      await fetchProjectDetail(false);
    } catch (err) {
      setRuleError(
        err instanceof Error
          ? err.message
          : tr("Gagal menghapus aturan.", "Failed deleting rule.")
      );
    } finally {
      setRuleBusy(false);
    }
  };

  const handleRefreshActivity = async () => {
    setActivityRefreshing(true);
    try {
      const logs = (await getProjectActivity(projectId, 50)) as ActivityLogRow[];
      setProject((prev) => (prev ? { ...prev, activityLogs: logs } : prev));
    } finally {
      setActivityRefreshing(false);
    }
  };

  // ================= HANDLER FILES (Split localUploading & driveUploading) =================
  const uploadOneFile = (file: File) =>
    new Promise<string | null>((resolve) => {
      const xhr = new XMLHttpRequest();
      xhr.open("POST", `/api/projects/${projectId}/upload`);
      xhr.upload.onprogress = (ev) => {
        if (ev.lengthComputable)
          setUploadProgress(Math.round((ev.loaded / ev.total) * 100));
      };
      xhr.onload = () => {
        try {
          const data = JSON.parse(xhr.responseText) as { error?: string };
          resolve(data.error || null);
        } catch {
          resolve(tr("Gagal mengunggah file.", "Failed to upload file."));
        }
      };
      xhr.onerror = () =>
        resolve(tr("Koneksi ke server gagal.", "Connection to server failed."));

      const formData = new FormData();
      formData.append("projectId", projectId);
      formData.append("file", file);
      xhr.send(formData);
    });

  const handleFiles = async (files: File[]) => {
    if (files.length === 0 || localUploading || driveUploading) return;

    setUploadError("");
    setLocalUploading(true);

    try {
      for (const file of files) {
        const ext = `.${extOf(file.name)}`;
        if (!ALLOWED_UPLOAD_EXT.includes(ext)) {
          setUploadError(
            tr(`Tipe ${ext} tidak diizinkan.`, `File type ${ext} is not allowed.`)
          );
          continue;
        }
        if (file.size > MAX_UPLOAD_BYTES) {
          setUploadError(
            tr(`${file.name} lebih dari 10 MB.`, `${file.name} exceeds 10 MB.`)
          );
          continue;
        }

        setUploadLabel(files.length > 1 ? file.name : "");
        setUploadProgress(0);
        const error = await uploadOneFile(file);
        if (error) setUploadError(error);
      }
      await fetchProjectDetail(false);
    } finally {
      setLocalUploading(false);
      setUploadProgress(0);
      setUploadLabel("");
    }
  };

  const handleUploadFile = (e: React.ChangeEvent<HTMLInputElement>) => {
    const files = Array.from(e.target.files || []);
    e.target.value = "";
    void handleFiles(files);
  };

  const handleDrop = (e: React.DragEvent) => {
    e.preventDefault();
    setIsDragging(false);
    if (localUploading || driveUploading || project?.myRole === "VIEWER") return;
    void handleFiles(Array.from(e.dataTransfer.files || []));
  };

  const handleDragOver = (e: React.DragEvent) => {
    e.preventDefault();
    if (!localUploading && !driveUploading && project?.myRole !== "VIEWER") {
      setIsDragging(true);
    }
  };

  const handleDeleteFile = (fileId: string) => {
    if (!confirm(tr("Hapus file ini?", "Delete this file?"))) return;
    startTransition(async () => {
      const result = await deleteAttachment(fileId);
      if (result?.error) alert(result.error);
      await fetchProjectDetail(false);
    });
  };

  // ================= HANDLER GOOGLE WORKSPACE =================
  const fetchLiveGoogleToken = async (): Promise<{
    accessToken: string;
    pickerApiKey: string;
    clientId: string;
  } | null> => {
    const res = await fetch("/api/google/token?includeToken=1", {
      cache: "no-store",
    });
    const data = (await res.json().catch(() => ({}))) as {
      configured?: boolean;
      connected?: boolean;
      accessToken?: string;
      email?: string | null;
      pickerApiKey?: string;
      clientId?: string;
      error?: string;
    };
    if (!res.ok || !data.connected || !data.accessToken) {
      setWorkspaceError(
        data.error ||
          tr(
            "Hubungkan Google Workspace terlebih dahulu.",
            "Connect Google Workspace first."
          )
      );
      return null;
    }
    setGoogleStatus({
      configured: Boolean(data.configured),
      connected: true,
      email: data.email || null,
      pickerApiKey: data.pickerApiKey || "",
      clientId: data.clientId || "",
    });
    return {
      accessToken: data.accessToken,
      pickerApiKey: data.pickerApiKey || "",
      clientId: data.clientId || "",
    };
  };

  const handleConnectGoogle = async () => {
    setWorkspaceError("");
    setWorkspaceBusy("connect");
    try {
      const res = await fetch(
        `/api/google/auth?format=json&returnTo=${encodeURIComponent(
          `/dashboard/project/${projectId}`
        )}`
      );
      const data = (await res.json().catch(() => ({}))) as {
        authUrl?: string;
        error?: string;
      };
      if (!res.ok || !data.authUrl) {
        setWorkspaceBusy(null);
        setWorkspaceError(
          data.error ||
            tr(
              "GOOGLE_CLIENT_ID / GOOGLE_CLIENT_SECRET belum dikonfigurasi di .env.",
              "GOOGLE_CLIENT_ID / GOOGLE_CLIENT_SECRET not configured in .env."
            )
        );
        return;
      }
      window.open(data.authUrl, "lockin_google_oauth", "width=540,height=680");

      const startedAt = Date.now();
      const iv = setInterval(async () => {
        const next = await fetchGoogleStatus();
        if (next?.connected) {
          clearInterval(iv);
          setWorkspaceBusy(null);
        } else if (Date.now() - startedAt > 120_000) {
          clearInterval(iv);
          setWorkspaceBusy(null);
        }
      }, 2000);
    } catch {
      setWorkspaceBusy(null);
      setWorkspaceError(
        tr("Gagal memulai otorisasi Google.", "Failed to start Google authorization.")
      );
    }
  };

  const uploadFileDirectToGoogleDrive = (file: File, accessToken: string) =>
    new Promise<{
      ok: boolean;
      error?: string;
      driveFile?: { id: string; name: string; mimeType: string };
    }>(async (resolve) => {
      try {
        const initRes = await fetch(
          "https://www.googleapis.com/upload/drive/v3/files?uploadType=resumable",
          {
            method: "POST",
            headers: {
              Authorization: `Bearer ${accessToken}`,
              "Content-Type": "application/json; charset=UTF-8",
              "X-Upload-Content-Type": file.type || "application/octet-stream",
              "X-Upload-Content-Length": String(file.size),
            },
            body: JSON.stringify({
              name: file.name,
              mimeType: file.type || "application/octet-stream",
            }),
          }
        );
        const uploadUrl = initRes.headers.get("Location");
        if (!initRes.ok || !uploadUrl) {
          const err = (await initRes.json().catch(() => ({}))) as {
            error?: { message?: string };
          };
          resolve({
            ok: false,
            error:
              err.error?.message ||
              tr("Gagal memulai unggahan ke Drive.", "Failed to initialize Drive upload."),
          });
          return;
        }

        const xhr = new XMLHttpRequest();
        xhr.open("PUT", uploadUrl);
        xhr.setRequestHeader(
          "Content-Type",
          file.type || "application/octet-stream"
        );
        xhr.upload.onprogress = (ev) => {
          if (ev.lengthComputable)
            setUploadProgress(Math.round((ev.loaded / ev.total) * 100));
        };
        xhr.onload = () => {
          if (xhr.status >= 200 && xhr.status < 300) {
            try {
              const parsed = JSON.parse(xhr.responseText) as {
                id: string;
                name: string;
                mimeType: string;
              };
              resolve({ ok: true, driveFile: parsed });
              return;
            } catch {
              resolve({
                ok: false,
                error: tr(
                  "Respon Google Drive tidak valid.",
                  "Invalid Google Drive response."
                ),
              });
              return;
            }
          }
          resolve({
            ok: false,
            error: tr(
              "Gagal mengunggah langsung ke Google Drive.",
              "Direct Google Drive upload failed."
            ),
          });
        };
        xhr.onerror = () =>
          resolve({
            ok: false,
            error: tr(
              "Koneksi langsung ke Google Drive gagal.",
              "Direct connection to Google Drive failed."
            ),
          });
        xhr.send(file);
      } catch {
        resolve({
          ok: false,
          error: tr(
            "Gagal mengunggah ke Google Drive.",
            "Failed uploading to Google Drive."
          ),
        });
      }
    });

  const handleUploadFilesToDrive = async (
    e: React.ChangeEvent<HTMLInputElement>
  ) => {
    const files = Array.from(e.target.files || []);
    e.target.value = "";
    if (!files.length || localUploading || driveUploading) return;

    setWorkspaceError("");
    setWorkspaceBusy("upload-drive");
    setDriveUploading(true);

    try {
      const auth = await fetchLiveGoogleToken();
      if (!auth) return;

      for (const file of files) {
        setUploadLabel(`Drive · ${file.name}`);
        setUploadProgress(0);
        const res = await uploadFileDirectToGoogleDrive(file, auth.accessToken);
        if (!res.ok || !res.driveFile?.id) {
          setWorkspaceError(
            res.error ||
              tr("Unggahan ke Google Drive gagal.", "Upload to Google Drive failed.")
          );
          continue;
        }
        const saveRes = await fetch(`/api/projects/${projectId}/workspace`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            action: "link",
            driveFileId: res.driveFile.id,
            name: res.driveFile.name || file.name,
            mimeType:
              res.driveFile.mimeType || file.type || "application/octet-stream",
            sizeBytes: file.size,
          }),
        });
        if (!saveRes.ok) {
          const err = (await saveRes.json().catch(() => ({}))) as {
            error?: string;
          };
          setWorkspaceError(
            err.error ||
              tr(
                "Gagal menyimpan tautan Drive ke project.",
                "Failed saving Drive link to project."
              )
          );
        }
      }
      await fetchProjectDetail(false);
    } finally {
      setDriveUploading(false);
      setUploadProgress(0);
      setUploadLabel("");
      setWorkspaceBusy(null);
    }
  };

  const openGooglePickerOrLinkModal = async () => {
    setWorkspaceError("");
    setLinkModalError("");
    const auth = await fetchLiveGoogleToken();
    if (!auth || !auth.pickerApiKey) {
      setLinkForm({ url: "", name: "" });
      setIsLinkModalOpen(true);
      return;
    }

    try {
      interface GooglePickerDoc {
        id: string;
        name?: string;
        mimeType?: string;
        url?: string;
        iconUrl?: string;
        sizeBytes?: number;
      }
      interface GooglePickerCallbackData {
        action?: string;
        docs?: GooglePickerDoc[];
      }
      interface GooglePickerBuilder {
        addView(view: unknown): GooglePickerBuilder;
        setOAuthToken(token: string): GooglePickerBuilder;
        setDeveloperKey(key: string): GooglePickerBuilder;
        setCallback(
          cb: (data: GooglePickerCallbackData) => void
        ): GooglePickerBuilder;
        build(): { setVisible(v: boolean): void };
      }
      interface GooglePickerNamespace {
        DocsView: new () => { setIncludeFolders(v: boolean): unknown };
        PickerBuilder: new () => GooglePickerBuilder;
      }

      const w = window as unknown as {
        gapi?: { load: (name: string, cb: () => void) => void };
        google?: { picker?: GooglePickerNamespace };
      };
      if (!w.gapi) {
        await new Promise<void>((resolve, reject) => {
          const s = document.createElement("script");
          s.src = "https://apis.google.com/js/api.js";
          s.async = true;
          s.onload = () => resolve();
          s.onerror = () => reject(new Error("picker script blocked"));
          document.head.appendChild(s);
        });
      }
      await new Promise<void>((resolve, reject) => {
        if (!w.gapi) return reject(new Error("gapi missing"));
        w.gapi.load("picker", () => resolve());
      });
      if (!w.google?.picker) throw new Error("picker missing");

      const view = new w.google.picker.DocsView().setIncludeFolders(true);
      const picker = new w.google.picker.PickerBuilder()
        .addView(view)
        .setOAuthToken(auth.accessToken)
        .setDeveloperKey(auth.pickerApiKey)
        .setCallback(async (data: GooglePickerCallbackData) => {
          if (
            data?.action !== "picked" ||
            !Array.isArray(data.docs) ||
            !data.docs[0]
          )
            return;
          const doc = data.docs[0];
          setWorkspaceBusy("linking");
          try {
            const res = await fetch(`/api/projects/${projectId}/workspace`, {
              method: "POST",
              headers: { "Content-Type": "application/json" },
              body: JSON.stringify({
                action: "link",
                driveFileId: doc.id,
                name: doc.name,
                mimeType: doc.mimeType,
                webViewLink: doc.url,
                iconUrl: doc.iconUrl,
                sizeBytes: Number(doc.sizeBytes) || 0,
              }),
            });
            if (!res.ok) {
              const err = (await res.json().catch(() => ({}))) as {
                error?: string;
              };
              setWorkspaceError(
                err.error ||
                  tr("Gagal menautkan file Picker.", "Failed linking Picker file.")
              );
            } else {
              await fetchProjectDetail(false);
            }
          } finally {
            setWorkspaceBusy(null);
          }
        })
        .build();
      picker.setVisible(true);
    } catch {
      setLinkForm({ url: "", name: "" });
      setLinkModalError("");
      setIsLinkModalOpen(true);
    }
  };

  const handleLinkSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!linkForm.url.trim()) return;
    setLinkModalError("");
    setWorkspaceBusy("linking");
    try {
      const res = await fetch(`/api/projects/${projectId}/workspace`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          action: "link",
          url: linkForm.url.trim(),
          name: linkForm.name.trim() || undefined,
        }),
      });
      const data = (await res.json().catch(() => ({}))) as { error?: string };
      if (!res.ok) {
        setLinkModalError(
          data.error ||
            tr(
              "Gagal menautkan link Google Workspace.",
              "Failed linking Google Workspace URL."
            )
        );
        return;
      }
      setIsLinkModalOpen(false);
      await fetchProjectDetail(false);
    } finally {
      setWorkspaceBusy(null);
    }
  };

  const handleCreateGoogleDoc = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!newDocForm.title.trim()) return;
    setCreateDocError("");
    setWorkspaceBusy("creating");
    try {
      const res = await fetch(`/api/projects/${projectId}/workspace`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          action: "create_doc",
          docType: newDocForm.docType,
          title: newDocForm.title.trim(),
        }),
      });
      const data = (await res.json().catch(() => ({}))) as {
        item?: WorkspaceLinkRow;
        error?: string;
      };
      if (!res.ok || !data.item) {
        setCreateDocError(
          data.error ||
            tr(
              "Gagal membuat dokumen Google Workspace.",
              "Failed creating Google Workspace file."
            )
        );
        return;
      }
      setIsCreateDocOpen(false);
      await fetchProjectDetail(false);
      setPreviewWorkspace(data.item);
    } finally {
      setWorkspaceBusy(null);
    }
  };

  const handleConfirmPromoteToDrive = async () => {
    if (!promoteConfirmFile) return;
    const attachmentId = promoteConfirmFile.id;
    setWorkspaceError("");
    setWorkspaceBusy(`promoting:${attachmentId}`);
    try {
      const res = await fetch(`/api/projects/${projectId}/workspace`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          action: "promote_local",
          attachmentId,
          keepLocal: promoteKeepLocal,
        }),
      });
      const data = (await res.json().catch(() => ({}))) as { error?: string };
      if (!res.ok) {
        setWorkspaceError(
          data.error ||
            tr(
              "Gagal mengunggah file lokal ke Google Drive.",
              "Failed promoting local file to Google Drive."
            )
        );
        return;
      }
      setPromoteConfirmFile(null);
      await fetchProjectDetail(false);
    } finally {
      setWorkspaceBusy(null);
    }
  };

  const handleShareWorkspaceItem = async (linkId: string) => {
    setWorkspaceError("");
    setWorkspaceBusy(`sharing:${linkId}`);
    try {
      const res = await fetch(`/api/projects/${projectId}/workspace`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action: "share_anyone", linkId }),
      });
      const data = (await res.json().catch(() => ({}))) as { error?: string };
      if (!res.ok) {
        setWorkspaceError(
          data.error ||
            tr(
              "Gagal membagikan link viewer Google Drive.",
              "Failed enabling Google Drive viewer link."
            )
        );
        return;
      }
      await fetchProjectDetail(false);
    } finally {
      setWorkspaceBusy(null);
    }
  };

  const handleUnlinkWorkspaceItem = async (linkId: string, name: string) => {
    if (
      !confirm(
        tr(
          `Lepas tautan "${name}" dari project? (File di Google Drive tetap aman)`,
          `Unlink "${name}" from this project? (Your Google Drive file stays intact)`
        )
      )
    )
      return;
    setWorkspaceError("");
    setWorkspaceBusy(`unlink:${linkId}`);
    try {
      const res = await fetch(
        `/api/projects/${projectId}/workspace?linkId=${encodeURIComponent(linkId)}`,
        {
          method: "DELETE",
        }
      );
      if (!res.ok) {
        const data = (await res.json().catch(() => ({}))) as { error?: string };
        setWorkspaceError(
          data.error || tr("Gagal melepas tautan.", "Failed unlinking file.")
        );
        return;
      }
      await fetchProjectDetail(false);
    } finally {
      setWorkspaceBusy(null);
    }
  };

  // ================= LOADING / ERROR FALLBACK =================
  if (isLoading) {
    return (
      <div className="h-full flex items-center justify-center">
        <Loader2 className="w-10 h-10 text-planetary dark:text-blue-400 animate-spin" />
      </div>
    );
  }

  if (loadError || !project) {
    return (
      <div className="p-8 max-w-xl mx-auto mt-16 text-center rounded-3xl bg-white dark:bg-[#111827] border border-venus/40 dark:border-slate-800 shadow-sm space-y-4">
        <AlertCircle className="w-10 h-10 text-red-500 mx-auto" />
        <h2 className="text-lg font-extrabold text-galaxy dark:text-slate-100">
          {tr("Gagal Memuat Project", "Failed to Load Project")}
        </h2>
        <p className="text-sm text-galaxy/60 dark:text-slate-400">
          {loadError || tr("Project tidak ditemukan.", "Project not found.")}
        </p>
        <div className="flex items-center justify-center gap-3 pt-2">
          <button
            type="button"
            onClick={() => void fetchProjectDetail(true)}
            className="inline-flex items-center gap-2 px-5 py-2.5 rounded-xl bg-planetary dark:bg-blue-600 text-white text-sm font-bold hover:bg-galaxy dark:hover:bg-blue-500 transition-colors cursor-pointer"
          >
            <RefreshCw className="w-4 h-4" />
            {tr("Coba Lagi", "Retry")}
          </button>
          <Link
            href="/dashboard/project"
            className="px-5 py-2.5 rounded-xl border border-venus/50 dark:border-slate-700 text-sm font-bold text-galaxy/75 dark:text-slate-300 hover:bg-venus/20 dark:hover:bg-slate-800"
          >
            {tr("Kembali", "Back")}
          </Link>
        </div>
      </div>
    );
  }

  const isOwner = project.myRole === "OWNER";
  const canEdit = project.myRole !== "VIEWER";

  const totalTasks = project.tasks?.length || 0;
  const doneTasks =
    project.tasks?.filter(
      (t) => t.status === "DONE" || t.workflowState === "DONE"
    ).length || 0;
  const progressPercentage =
    totalTasks === 0 ? 0 : Math.round((doneTasks / totalTasks) * 100);

  let projectStatus = tr("DRAF", "DRAFT");
  let statusColor =
    "bg-galaxy/10 dark:bg-slate-800 text-galaxy/60 dark:text-slate-300";
  if (totalTasks > 0 && progressPercentage < 100) {
    projectStatus = tr("BERJALAN", "IN PROGRESS");
    statusColor =
      "bg-sky-100 dark:bg-sky-950/60 text-sky-700 dark:text-sky-300";
  } else if (totalTasks > 0 && progressPercentage === 100) {
    projectStatus = tr("SELESAI", "COMPLETED");
    statusColor =
      "bg-emerald-100 dark:bg-emerald-950/60 text-emerald-700 dark:text-emerald-300";
  }

  const tabs: Array<{ key: TabKey; label: string; Icon: typeof LayoutDashboard }> = [
    { key: "overview", label: tr("Ringkasan", "Overview"), Icon: LayoutDashboard },
    { key: "kanban", label: tr("Kanban", "Kanban"), Icon: Columns3 },
    { key: "table", label: tr("Tabel", "Table"), Icon: Table2 },
    { key: "timeline", label: tr("Linimasa", "Timeline"), Icon: GanttChart },
    { key: "finance", label: tr("Keuangan & Anggaran", "Finance & Budget"), Icon: Wallet },
    { key: "rules", label: tr("Aturan & Aktivitas", "Rules & Activity"), Icon: Zap },
  ];

  const sharePortalPath = project.shareToken
    ? `/share/project/${project.shareToken}`
    : null;

  const isAnyUploading = localUploading || driveUploading;
  const financeItems = profitability?.recentItems ?? [];
  const totalUang = profitability?.netCashflow ?? 0;

  return (
    <div className="p-6 md:p-8 h-full max-w-7xl mx-auto flex flex-col overflow-y-auto">
      <div className="flex flex-wrap items-center justify-between gap-3 mb-5">
        <Link
          href="/dashboard/project"
          className="flex items-center text-planetary dark:text-blue-400 font-bold text-sm hover:opacity-75 transition-opacity w-fit"
        >
          <ArrowLeft className="w-4 h-4 mr-2" />{" "}
          {tr("Kembali ke Projects", "Back to Projects")}
        </Link>

        <div className="flex items-center gap-2">
          <span
            className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full text-[11px] font-bold border ${
              sseConnected
                ? "bg-emerald-50 dark:bg-emerald-950/40 border-emerald-200 dark:border-emerald-800 text-emerald-700 dark:text-emerald-300"
                : "bg-slate-100 dark:bg-slate-800 border-slate-200 dark:border-slate-700 text-slate-500 dark:text-slate-400"
            }`}
          >
            <Radio className={`w-3 h-3 ${sseConnected ? "animate-pulse" : ""}`} />
            {sseConnected ? tr("Sinkron Langsung", "Live Sync") : tr("Menghubungkan...", "Connecting...")}
          </span>
        </div>
      </div>

      {/* HERO HEADER */}
      <div className="bg-white dark:bg-[#111827] rounded-3xl p-6 md:p-8 shadow-sm border border-venus/30 dark:border-slate-800 mb-6 relative">
        <div className="flex flex-col md:flex-row md:justify-between md:items-start mb-5 gap-4">
          <div className="flex-1 min-w-0">
            <h1 className="text-3xl md:text-4xl font-extrabold text-galaxy dark:text-slate-100 mb-2 leading-tight break-words">
              {project.name}
            </h1>
            <p className="text-galaxy/55 dark:text-slate-400 text-sm max-w-2xl">
              {project.description ||
                tr(
                  "Workspace kolaboratif untuk memantau tugas, jadwal, keuangan, otomasi, dan file project secara real-time.",
                  "Collaborative workspace to track tasks, timeline, budget, automation rules, and project files in real time."
                )}
            </p>
          </div>
          <div className="flex flex-wrap md:flex-col items-start md:items-end gap-2 shrink-0">
            <span
              className={`px-4 py-1.5 rounded-full text-xs font-extrabold tracking-widest uppercase ${statusColor}`}
            >
              {projectStatus}
            </span>
            <span className="px-3 py-1 rounded-full text-[10px] font-extrabold tracking-widest uppercase bg-milkyway dark:bg-slate-800 border border-venus/60 dark:border-slate-700 text-galaxy/70 dark:text-slate-300">
              {tr("Kamu:", "You:")} {project.myRole}
            </span>
          </div>
        </div>

        <div className="bg-milkyway/50 dark:bg-slate-800/60 p-4 rounded-2xl border border-venus/40 dark:border-slate-700/70">
          <div className="flex justify-between text-sm font-bold text-galaxy/75 dark:text-slate-300 mb-2">
            <span>{tr("Progres Workspace", "Workspace Progress")}</span>
            <span
              className={
                progressPercentage === 100
                  ? "text-emerald-600 dark:text-emerald-400"
                  : "text-planetary dark:text-blue-400"
              }
            >
              {progressPercentage}% {tr("Selesai", "Completed")} ({doneTasks}/{totalTasks}{" "}
              {tr("Tugas", "Tasks")})
            </span>
          </div>
          <div className="h-3 w-full bg-venus/50 dark:bg-slate-700 rounded-full overflow-hidden">
            <div
              className={`h-full rounded-full transition-all duration-700 ${
                progressPercentage === 100 ? "bg-emerald-500" : "bg-[#1e3a8a] dark:bg-blue-500"
              }`}
              style={{ width: `${progressPercentage}%` }}
            />
          </div>
        </div>
      </div>

      {/* VIEW SWITCHER TABS */}
      <div
        className="flex items-center gap-1.5 overflow-x-auto pb-2 mb-6 shrink-0"
        role="tablist"
        aria-label={tr("Tampilan Project", "Project Views")}
      >
        {tabs.map(({ key, label, Icon }) => {
          const active = activeTab === key;
          return (
            <button
              key={key}
              type="button"
              role="tab"
              aria-selected={active}
              onClick={() => {
                setActiveTab(key);
                if (key === "finance") void fetchProfitability();
              }}
              className={`inline-flex items-center gap-2 px-4 py-2.5 rounded-xl text-xs font-extrabold whitespace-nowrap transition-all cursor-pointer border ${
                active
                  ? "bg-planetary dark:bg-blue-600 text-white border-planetary dark:border-blue-600 shadow-sm"
                  : "bg-white dark:bg-[#111827] text-galaxy/70 dark:text-slate-300 border-venus/40 dark:border-slate-800 hover:border-planetary/50 dark:hover:border-blue-500/60"
              }`}
            >
              <Icon className="w-4 h-4" />
              {label}
            </button>
          );
        })}
      </div>

      {/* ================= TAB: OVERVIEW ================= */}
      {activeTab === "overview" && (
        <div className="grid grid-cols-1 lg:grid-cols-3 gap-6 pb-10">
          {/* KOLOM KIRI */}
          <div className="lg:col-span-2 space-y-6">
            {/* TASKS */}
            <div className="bg-white dark:bg-[#111827] rounded-3xl p-6 shadow-sm border border-venus/30 dark:border-slate-800 flex flex-col h-[420px]">
              <div className="flex justify-between items-center mb-5 pb-4 border-b border-venus/30 dark:border-slate-800 shrink-0">
                <h3 className="font-extrabold text-galaxy dark:text-slate-100 flex items-center gap-2 text-lg">
                  <CheckSquare className="w-5 h-5 text-planetary dark:text-blue-400" />{" "}
                  {tr("Tugas Project", "Project Tasks")}
                </h3>
                {canEdit && (
                  <button
                    type="button"
                    onClick={() => openTaskModal()}
                    className="px-3 py-1.5 rounded-lg bg-sky/20 dark:bg-blue-950/60 text-planetary dark:text-blue-300 font-bold text-sm flex items-center gap-2 hover:bg-planetary hover:text-white dark:hover:bg-blue-600 dark:hover:text-white transition-colors cursor-pointer"
                  >
                    <Plus className="w-4 h-4" /> {tr("Tambah Tugas", "Add Task")}
                  </button>
                )}
              </div>
              <div className="flex-1 overflow-y-auto space-y-3 pr-2 custom-scrollbar">
                {project.tasks?.length === 0 ? (
                  <div className="h-full flex flex-col items-center justify-center opacity-50">
                    <CheckSquare className="w-12 h-12 mb-3 text-galaxy/30 dark:text-slate-600" />
                    <p className="text-sm font-bold text-galaxy/50 dark:text-slate-400">
                      {tr("Belum ada tugas.", "No tasks yet.")}
                    </p>
                  </div>
                ) : (
                  project.tasks.map((task) => {
                    const taskPerson = task.assignee || task.user;
                    const wf = normalizeTaskWorkflow(task);
                    const isDone = task.status === "DONE" || wf === "DONE";
                    return (
                      <div
                        key={task.id}
                        onClick={() => setSelectedTaskId(task.id)}
                        className={`flex items-center justify-between p-3.5 border border-venus/50 dark:border-slate-700/70 bg-[#F8F9FB] dark:bg-slate-800/70 hover:bg-white dark:hover:bg-slate-800 rounded-xl group transition-all cursor-pointer ${
                          isPending ? "opacity-50" : ""
                        }`}
                      >
                        <div className="flex items-center gap-3 min-w-0">
                          <button
                            type="button"
                            onClick={(e) => {
                              e.stopPropagation();
                              if (canEdit) handleToggleTask(task.id, task.status);
                            }}
                            aria-label={
                              isDone
                                ? tr("Tandai tugas belum selesai", "Mark task incomplete")
                                : tr("Tandai tugas selesai", "Mark task done")
                            }
                            className={`hover:scale-110 transition-transform shrink-0 ${
                              canEdit ? "cursor-pointer" : "cursor-default"
                            }`}
                          >
                            <CheckCircle2
                              className={`w-5 h-5 ${
                                isDone
                                  ? "text-emerald-500"
                                  : "text-galaxy/30 dark:text-slate-500 hover:text-emerald-400"
                              }`}
                            />
                          </button>
                          <div className="min-w-0">
                            <p
                              className={`text-sm font-bold truncate ${
                                isDone
                                  ? "text-galaxy/40 dark:text-slate-500 line-through"
                                  : "text-galaxy dark:text-slate-100"
                              }`}
                            >
                              {task.title}
                            </p>
                            <div className="flex flex-wrap items-center gap-2 mt-1">
                              <span
                                className={`text-[10px] font-extrabold tracking-wider px-2 py-0.5 rounded-md inline-block ${getQuadrantBadgeClass(task.quadrant)}`}
                              >
                                {task.quadrant}
                              </span>
                              <span
                                className={`text-[10px] font-extrabold px-2 py-0.5 rounded-md ${getWorkflowBadgeClass(wf)}`}
                              >
                                {getWorkflowLabel(wf, lang)}
                              </span>
                              {taskPerson ? (
                                <span className="inline-flex items-center gap-1.5 text-[10px] font-bold text-planetary dark:text-blue-400">
                                  {taskPerson.avatar ? (
                                    // eslint-disable-next-line @next/next/no-img-element
                                    <img
                                      src={taskPerson.avatar}
                                      alt={taskPerson.name || ""}
                                      className="w-4 h-4 rounded-full object-cover border border-venus/60 dark:border-slate-600"
                                    />
                                  ) : (
                                    <span className="w-4 h-4 rounded-full bg-planetary/15 dark:bg-blue-900/60 text-planetary dark:text-blue-300 text-[9px] font-extrabold inline-flex items-center justify-center">
                                      {(taskPerson.name || "?").charAt(0).toUpperCase()}
                                    </span>
                                  )}
                                  <span>{taskPerson.name || tr("Anggota", "Member")}</span>
                                </span>
                              ) : (
                                <span className="text-[10px] font-bold text-galaxy/45 dark:text-slate-500">
                                  {tr("belum ditugaskan", "unassigned")}
                                </span>
                              )}
                            </div>
                          </div>
                        </div>
                        <div
                          className="flex items-center gap-2.5 shrink-0"
                          onClick={(e) => e.stopPropagation()}
                        >
                          {task.dueDate && (
                            <span className="text-[11px] text-galaxy/55 dark:text-slate-300 font-bold hidden sm:block bg-white dark:bg-slate-900 px-2 py-1 border border-venus/50 dark:border-slate-700 rounded-lg">
                              🗓️{" "}
                              {new Date(task.dueDate).toLocaleDateString(locale, {
                                day: "numeric",
                                month: "short",
                              })}
                            </span>
                          )}
                          {canEdit && (
                            <div className="flex items-center gap-2 opacity-0 group-hover:opacity-100 focus-within:opacity-100 transition-opacity">
                              <button
                                type="button"
                                onClick={() => openTaskModal(task)}
                                aria-label={tr("Edit tugas", "Edit task")}
                                className="text-galaxy/40 dark:text-slate-400 hover:text-planetary dark:hover:text-blue-400 cursor-pointer"
                              >
                                <Edit className="w-4 h-4" />
                              </button>
                              <button
                                type="button"
                                onClick={() => handleDeleteTask(task.id)}
                                aria-label={tr("Hapus tugas", "Delete task")}
                                className="text-galaxy/40 dark:text-slate-400 hover:text-red-500 cursor-pointer"
                              >
                                <Trash2 className="w-4 h-4" />
                              </button>
                            </div>
                          )}
                        </div>
                      </div>
                    );
                  })
                )}
              </div>
            </div>

            {/* MEMBERS, INVITES & PUBLIC CLIENT PORTAL (PM-08) */}
            <div className="bg-white dark:bg-[#111827] rounded-3xl p-6 shadow-sm border border-venus/30 dark:border-slate-800 space-y-5">
              <div className="flex flex-wrap justify-between items-center gap-3 pb-4 border-b border-venus/30 dark:border-slate-800">
                <h3 className="font-extrabold text-galaxy dark:text-slate-100 flex items-center gap-2">
                  <Users className="w-5 h-5 text-galaxy/55 dark:text-slate-400" />{" "}
                  {tr("Anggota, Undangan & Portal Klien", "Members, Invites & Client Portal")}
                </h3>
                {isOwner && (
                  <button
                    type="button"
                    onClick={() => {
                      setMemberModalError("");
                      setCreatedInviteInfo(null);
                      setIsMemberModalOpen(true);
                    }}
                    className="px-3 py-1.5 rounded-lg bg-sky/20 dark:bg-blue-950/60 text-planetary dark:text-blue-300 font-bold text-sm flex items-center gap-2 hover:bg-planetary hover:text-white dark:hover:bg-blue-600 dark:hover:text-white transition-colors cursor-pointer"
                  >
                    <Plus className="w-4 h-4" /> {tr("Undang Anggota", "Invite Member")}
                  </button>
                )}
              </div>

              <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                <div className="flex items-center gap-3 p-3 border border-venus/50 dark:border-slate-700 bg-milkyway dark:bg-slate-800/70 rounded-xl">
                  <div className="w-10 h-10 rounded-full bg-[#1e3a8a] text-white flex items-center justify-center font-bold shadow-inner overflow-hidden shrink-0">
                    {project.owner?.avatar ? (
                      // eslint-disable-next-line @next/next/no-img-element
                      <img
                        src={project.owner.avatar}
                        alt={project.owner?.name || tr("Pemilik", "Owner")}
                        className="w-full h-full object-cover rounded-full"
                      />
                    ) : (
                      (project.owner?.name || project.owner?.email || "O")
                        .charAt(0)
                        .toUpperCase()
                    )}
                  </div>
                  <div className="flex-1 min-w-0">
                    <p className="font-bold text-galaxy dark:text-slate-100 text-sm truncate">
                      {`${project.owner?.name || tr("Pemilik", "Owner")}${
                        isOwner ? tr(" (Saya)", " (You)") : ""
                      }`}
                    </p>
                    <p className="text-[10px] text-galaxy/50 dark:text-slate-400 font-bold truncate">
                      {project.owner?.email || tr("Pemilik project", "Project owner")}
                    </p>
                  </div>
                  <span className="text-[10px] font-extrabold tracking-wider uppercase px-2 py-1 rounded-lg bg-planetary/10 dark:bg-blue-950/60 border border-planetary/20 dark:border-blue-800 text-planetary dark:text-blue-300 shrink-0">
                    OWNER
                  </span>
                </div>

                {project.members?.map((mem) => {
                  const memberName =
                    mem.user?.name || mem.user?.email || tr("Anggota", "Member");
                  const memberInitial = memberName.charAt(0).toUpperCase();
                  return (
                    <div
                      key={mem.id}
                      className="flex items-center gap-3 p-3 border border-venus/50 dark:border-slate-700 bg-white dark:bg-slate-800/50 rounded-xl"
                    >
                      <div className="w-10 h-10 rounded-full bg-planetary text-white flex items-center justify-center font-bold shadow-inner overflow-hidden shrink-0">
                        {mem.user?.avatar ? (
                          // eslint-disable-next-line @next/next/no-img-element
                          <img
                            src={mem.user.avatar}
                            alt={memberName}
                            className="w-full h-full object-cover rounded-full"
                          />
                        ) : (
                          memberInitial
                        )}
                      </div>
                      <div className="flex-1 min-w-0">
                        <p className="font-bold text-galaxy dark:text-slate-100 text-sm line-clamp-1">
                          {memberName}
                        </p>
                        <p className="text-[10px] text-galaxy/50 dark:text-slate-400 font-bold truncate">
                          {mem.user?.email}
                        </p>
                      </div>
                      {isOwner ? (
                        <div className="flex items-center gap-1.5 shrink-0">
                          <select
                            value={mem.role}
                            onChange={(e) => handleMemberRole(mem.id, e.target.value)}
                            disabled={isPending}
                            aria-label={tr("Ubah peran anggota", "Change member role")}
                            className="text-[10px] font-extrabold tracking-wider uppercase bg-milkyway dark:bg-slate-900 border border-venus/60 dark:border-slate-700 rounded-lg px-2 py-1 text-galaxy/75 dark:text-slate-200 outline-none"
                          >
                            <option value="EDITOR">Editor</option>
                            <option value="VIEWER">Viewer</option>
                          </select>
                          <button
                            type="button"
                            onClick={() => handleRemoveMember(mem.id, memberName)}
                            aria-label={tr("Keluarkan anggota", "Remove member")}
                            className="text-galaxy/35 dark:text-slate-500 hover:text-red-500 transition-colors cursor-pointer"
                            title={tr("Keluarkan anggota", "Remove member")}
                          >
                            <Trash2 className="w-4 h-4" />
                          </button>
                        </div>
                      ) : (
                        <span className="text-[10px] font-extrabold tracking-wider uppercase px-2 py-1 rounded-lg bg-milkyway dark:bg-slate-900 border border-venus/60 dark:border-slate-700 text-galaxy/60 dark:text-slate-300 shrink-0">
                          {mem.role}
                        </span>
                      )}
                    </div>
                  );
                })}
              </div>

              {/* OWNER: Pending Invites List */}
              {isOwner && project.invites && project.invites.length > 0 && (
                <div className="pt-4 border-t border-venus/30 dark:border-slate-800 space-y-2">
                  <p className="text-[11px] font-extrabold uppercase tracking-wider text-galaxy/55 dark:text-slate-400 flex items-center gap-1.5">
                    <Mail className="w-3.5 h-3.5" />
                    {tr("Undangan Email", "Email Invitations")} ({project.invites.length})
                  </p>
                  <div className="space-y-1.5 max-h-40 overflow-y-auto pr-1 custom-scrollbar">
                    {project.invites.map((inv) => {
                      const claimUrl = `/invites/${inv.token}`;
                      return (
                        <div
                          key={inv.id}
                          className="flex flex-wrap items-center justify-between gap-2 px-3 py-2 rounded-xl bg-[#F8F9FB] dark:bg-slate-800/60 border border-venus/40 dark:border-slate-700/60 text-xs"
                        >
                          <div className="min-w-0">
                            <span className="font-bold text-galaxy dark:text-slate-100">
                              {inv.email}
                            </span>
                            <span className="ml-2 text-[10px] font-extrabold px-1.5 py-0.5 rounded bg-venus/30 dark:bg-slate-700 text-galaxy/70 dark:text-slate-300">
                              {inv.role}
                            </span>
                            <span
                              className={`ml-1.5 text-[10px] font-extrabold px-1.5 py-0.5 rounded ${
                                inv.status === "ACCEPTED"
                                  ? "bg-emerald-100 dark:bg-emerald-950/60 text-emerald-700 dark:text-emerald-300"
                                  : inv.status === "PENDING"
                                    ? "bg-amber-100 dark:bg-amber-950/60 text-amber-700 dark:text-amber-300"
                                    : "bg-slate-200 dark:bg-slate-700 text-slate-600 dark:text-slate-300"
                              }`}
                            >
                              {inv.status}
                            </span>
                          </div>
                          {inv.status === "PENDING" && (
                            <button
                              type="button"
                              onClick={() => void copyToClipboard(claimUrl, `inv:${inv.id}`)}
                              className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg border border-venus/60 dark:border-slate-600 bg-white dark:bg-slate-900 text-[11px] font-bold text-planetary dark:text-blue-400 hover:bg-planetary hover:text-white dark:hover:bg-blue-600 dark:hover:text-white transition-colors cursor-pointer"
                            >
                              {copiedKey === `inv:${inv.id}` ? (
                                <Check className="w-3 h-3" />
                              ) : (
                                <Copy className="w-3 h-3" />
                              )}
                              {copiedKey === `inv:${inv.id}`
                                ? tr("Disalin!", "Copied!")
                                : tr("Salin Link", "Copy Link")}
                            </button>
                          )}
                        </div>
                      );
                    })}
                  </div>
                </div>
              )}

              {/* OWNER: Public Client Portal Toggle (PM-08) */}
              {isOwner && (
                <div className="pt-4 border-t border-venus/30 dark:border-slate-800">
                  <div className="rounded-2xl border border-indigo-200/70 dark:border-indigo-900/60 bg-indigo-50/50 dark:bg-indigo-950/25 p-4 space-y-3">
                    <div className="flex flex-wrap items-center justify-between gap-3">
                      <div className="flex items-center gap-2.5">
                        <Globe className="w-4 h-4 text-indigo-600 dark:text-indigo-400 shrink-0" />
                        <div>
                          <p className="text-xs font-extrabold text-galaxy dark:text-slate-100">
                            {tr("Portal Klien Publik (Read-Only)", "Public Client Portal (Read-Only)")}
                          </p>
                          <p className="text-[11px] text-galaxy/55 dark:text-slate-400">
                            {tr(
                              "Bagikan progres, milestone, dan daftar tugas ke klien tanpa perlu login.",
                              "Share read-only progress, milestones, and tasks with clients without login."
                            )}
                          </p>
                        </div>
                      </div>
                      <button
                        type="button"
                        disabled={portalBusy}
                        onClick={() => void handleToggleSharePortal()}
                        className={`px-3.5 py-1.5 rounded-xl text-xs font-extrabold transition-colors cursor-pointer disabled:opacity-50 ${
                          project.shareEnabled
                            ? "bg-emerald-600 text-white hover:bg-emerald-700"
                            : "bg-white dark:bg-slate-800 border border-venus/60 dark:border-slate-700 text-galaxy dark:text-slate-200 hover:border-indigo-500"
                        }`}
                      >
                        {portalBusy
                          ? tr("Menyimpan...", "Updating...")
                          : project.shareEnabled
                            ? tr("Portal Aktif", "Portal Enabled")
                            : tr("Aktifkan Portal", "Enable Portal")}
                      </button>
                    </div>

                    {portalError && (
                      <p className="text-xs font-bold text-red-600 dark:text-red-400">
                        {portalError}
                      </p>
                    )}

                    {project.shareEnabled && sharePortalPath && (
                      <div className="flex flex-wrap items-center gap-2 pt-1">
                        <code className="flex-1 min-w-[200px] px-3 py-2 rounded-xl bg-white dark:bg-slate-900 border border-indigo-200/70 dark:border-slate-700 text-[11px] font-bold text-indigo-700 dark:text-indigo-300 truncate">
                          {sharePortalPath}
                        </code>
                        <button
                          type="button"
                          onClick={() => void copyToClipboard(sharePortalPath, "portal")}
                          className="inline-flex items-center gap-1.5 px-3 py-2 rounded-xl bg-indigo-600 hover:bg-indigo-700 text-white text-xs font-bold transition-colors cursor-pointer"
                        >
                          {copiedKey === "portal" ? (
                            <Check className="w-3.5 h-3.5" />
                          ) : (
                            <Copy className="w-3.5 h-3.5" />
                          )}
                          {copiedKey === "portal"
                            ? tr("Disalin!", "Copied!")
                            : tr("Salin Link", "Copy Link")}
                        </button>
                        <a
                          href={sharePortalPath}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="inline-flex items-center gap-1 px-3 py-2 rounded-xl border border-indigo-300 dark:border-indigo-700 text-indigo-700 dark:text-indigo-300 text-xs font-bold hover:bg-indigo-100 dark:hover:bg-indigo-950/60 transition-colors"
                        >
                          <ExternalLink className="w-3.5 h-3.5" />
                          {tr("Buka", "Open")}
                        </a>
                      </div>
                    )}
                  </div>
                </div>
              )}

              {!isOwner && (
                <div className="pt-4 border-t border-venus/30 dark:border-slate-800 flex justify-end">
                  <button
                    type="button"
                    onClick={handleLeaveProject}
                    disabled={isPending}
                    className="px-3.5 py-2 rounded-xl bg-white dark:bg-slate-900 border border-venus/60 dark:border-slate-700 text-red-600 dark:text-red-400 font-bold text-sm hover:bg-red-50 dark:hover:bg-red-950/50 transition-colors cursor-pointer"
                  >
                    {tr("Keluar dari Project", "Leave Project")}
                  </button>
                </div>
              )}
            </div>

            {/* FILES & GOOGLE WORKSPACE */}
            <div
              className={`bg-white dark:bg-[#111827] rounded-3xl p-6 shadow-sm border transition-colors ${
                isDragging
                  ? "border-planetary dark:border-blue-500 bg-planetary/5 dark:bg-blue-950/20"
                  : "border-venus/30 dark:border-slate-800"
              }`}
              onDragOver={handleDragOver}
              onDragLeave={() => setIsDragging(false)}
              onDrop={handleDrop}
            >
              <div className="flex flex-wrap justify-between items-center gap-3 mb-4 pb-4 border-b border-venus/30 dark:border-slate-800">
                <h3 className="font-extrabold text-galaxy dark:text-slate-100 flex items-center gap-2">
                  {tr("Berkas Project", "Project Files")}
                </h3>
                <div className="flex flex-wrap items-center gap-2">
                  <a
                    href={`/api/projects/${projectId}/export`}
                    className="px-3 py-1.5 rounded-lg bg-white dark:bg-slate-800 border border-venus/50 dark:border-slate-700 text-galaxy/75 dark:text-slate-200 font-bold text-xs hover:border-planetary dark:hover:border-blue-400 hover:text-planetary dark:hover:text-blue-400 transition-colors"
                  >
                    {tr("Ekspor CSV", "Export CSV")}
                  </a>
                  {canEdit && (
                    <label
                      className={`px-3 py-1.5 rounded-lg bg-sky/20 dark:bg-blue-950/60 text-planetary dark:text-blue-300 font-bold text-xs flex items-center gap-1.5 transition-colors ${
                        localUploading
                          ? "opacity-50 cursor-wait"
                          : "cursor-pointer hover:bg-planetary hover:text-white dark:hover:bg-blue-600 dark:hover:text-white"
                      }`}
                    >
                      {localUploading ? (
                        <Loader2 className="w-3.5 h-3.5 animate-spin" />
                      ) : (
                        <Plus className="w-3.5 h-3.5" />
                      )}
                      {localUploading
                        ? tr("Mengunggah Lokal...", "Uploading Local...")
                        : tr("Unggah Lokal (Offline)", "Upload Local (Offline)")}
                      <input
                        type="file"
                        multiple
                        className="hidden"
                        onChange={handleUploadFile}
                        disabled={isAnyUploading}
                        accept=".pdf,.png,.jpg,.jpeg,.webp,.gif,.txt,.csv,.md,.docx,.xlsx,.pptx,.zip"
                      />
                    </label>
                  )}
                </div>
              </div>

              {/* GOOGLE WORKSPACE TOOLBAR */}
              <div className="mb-4 rounded-2xl border border-blue-200/70 dark:border-slate-700 bg-blue-50/50 dark:bg-slate-800/60 p-3.5">
                <div className="flex flex-wrap items-center justify-between gap-2.5">
                  <div className="flex items-center gap-2 min-w-0">
                    <Cloud className="w-4 h-4 text-[#2e42a5] dark:text-blue-400 shrink-0" />
                    <span className="text-xs font-extrabold text-galaxy dark:text-slate-100 truncate">
                      {googleStatus?.connected
                        ? tr(
                            `Google Workspace (${googleStatus.email || "Terhubung"})`,
                            `Google Workspace (${googleStatus.email || "Connected"})`
                          )
                        : tr(
                            "Google Workspace (Drive · Docs · Sheets · Slides)",
                            "Google Workspace (Drive · Docs · Sheets · Slides)"
                          )}
                    </span>
                  </div>

                  {canEdit && (
                    <div className="flex flex-wrap items-center gap-1.5">
                      {googleStatus?.connected ? (
                        <>
                          <label
                            className={`px-2.5 py-1.5 rounded-lg bg-[#2e42a5] dark:bg-blue-600 text-white font-bold text-[11px] flex items-center gap-1.5 transition-colors ${
                              driveUploading
                                ? "opacity-50 cursor-wait"
                                : "cursor-pointer hover:bg-blue-800 dark:hover:bg-blue-500"
                            }`}
                          >
                            {driveUploading ? (
                              <Loader2 className="w-3.5 h-3.5 animate-spin" />
                            ) : (
                              <UploadCloud className="w-3.5 h-3.5" />
                            )}
                            {driveUploading
                              ? tr("Mengunggah Drive...", "Uploading Drive...")
                              : tr("Unggah ke Drive", "Upload to Drive")}
                            <input
                              type="file"
                              multiple
                              className="hidden"
                              onChange={handleUploadFilesToDrive}
                              disabled={isAnyUploading}
                            />
                          </label>
                          <button
                            type="button"
                            onClick={openGooglePickerOrLinkModal}
                            disabled={workspaceBusy !== null}
                            className="px-2.5 py-1.5 rounded-lg bg-white dark:bg-slate-800 border border-venus/60 dark:border-slate-600 text-galaxy dark:text-slate-100 font-bold text-[11px] flex items-center gap-1 hover:border-planetary dark:hover:border-blue-400 hover:text-planetary dark:hover:text-blue-400 transition-colors cursor-pointer"
                          >
                            <Link2 className="w-3.5 h-3.5" />
                            {googleStatus.pickerApiKey
                              ? tr("Pilih Drive", "Pick Drive")
                              : tr("Tautkan Link", "Link Drive")}
                          </button>
                          <button
                            type="button"
                            onClick={() => {
                              setNewDocForm({ docType: "DOCS", title: "" });
                              setCreateDocError("");
                              setIsCreateDocOpen(true);
                            }}
                            disabled={workspaceBusy !== null}
                            className="px-2.5 py-1.5 rounded-lg bg-white dark:bg-slate-800 border border-blue-200 dark:border-slate-600 text-blue-700 dark:text-blue-300 font-bold text-[11px] flex items-center gap-1 hover:bg-blue-50 dark:hover:bg-slate-700 transition-colors cursor-pointer"
                          >
                            <FileText className="w-3.5 h-3.5" /> + Docs / Sheets / Slides
                          </button>
                        </>
                      ) : (
                        <button
                          type="button"
                          onClick={handleConnectGoogle}
                          disabled={workspaceBusy === "connect"}
                          className="px-3 py-1.5 rounded-lg bg-[#2e42a5] dark:bg-blue-600 text-white font-bold text-[11px] flex items-center gap-1.5 hover:bg-blue-800 dark:hover:bg-blue-500 transition-colors cursor-pointer disabled:opacity-50"
                        >
                          {workspaceBusy === "connect" ? (
                            <Loader2 className="w-3.5 h-3.5 animate-spin" />
                          ) : (
                            <Cloud className="w-3.5 h-3.5" />
                          )}
                          {tr("Hubungkan Google Workspace", "Connect Google Workspace")}
                        </button>
                      )}
                    </div>
                  )}
                </div>
              </div>

              {isAnyUploading && (
                <div className="mb-3">
                  <div className="flex justify-between text-[10px] font-bold text-galaxy/60 dark:text-slate-400 mb-1">
                    <span className="truncate max-w-[70%]">
                      {uploadLabel ||
                        (driveUploading
                          ? tr("Mengunggah ke Google Drive...", "Uploading to Google Drive...")
                          : tr("Mengunggah file lokal...", "Uploading local file..."))}
                    </span>
                    <span>{uploadProgress}%</span>
                  </div>
                  <div className="h-1.5 w-full bg-venus/50 dark:bg-slate-700 rounded-full overflow-hidden">
                    <div
                      className="h-full bg-planetary dark:bg-blue-500 transition-all duration-200"
                      style={{ width: `${uploadProgress}%` }}
                    />
                  </div>
                </div>
              )}

              {(uploadError || workspaceError) && (
                <p className="text-xs font-bold text-red-600 dark:text-red-400 mb-3">
                  {uploadError || workspaceError}
                </p>
              )}

              {/* DAFTAR FILE GOOGLE WORKSPACE */}
              {project.workspaceLinks?.length > 0 && (
                <div className="space-y-2 mb-4">
                  <p className="text-[10px] font-extrabold uppercase tracking-wider text-galaxy/50 dark:text-slate-400">
                    {tr("Tersimpan di Google Workspace", "Stored on Google Workspace")}
                  </p>
                  {project.workspaceLinks.map((item) => {
                    const badge =
                      item.kind === "DOCS"
                        ? {
                            label: "DOCS",
                            cls: "bg-blue-100 text-blue-700 dark:bg-blue-950/60 dark:text-blue-300",
                            Icon: FileText,
                          }
                        : item.kind === "SHEETS"
                          ? {
                              label: "SHEETS",
                              cls: "bg-emerald-100 text-emerald-700 dark:bg-emerald-950/60 dark:text-emerald-300",
                              Icon: FileSpreadsheet,
                            }
                          : item.kind === "SLIDES"
                            ? {
                                label: "SLIDES",
                                cls: "bg-amber-100 text-amber-700 dark:bg-amber-950/60 dark:text-amber-300",
                                Icon: Presentation,
                              }
                            : {
                                label: "DRIVE",
                                cls: "bg-indigo-100 text-indigo-700 dark:bg-indigo-950/60 dark:text-indigo-300",
                                Icon: HardDrive,
                              };
                    const BadgeIcon = badge.Icon;

                    return (
                      <div
                        key={item.id}
                        className="flex items-center justify-between gap-3 p-3 border border-blue-200/60 dark:border-slate-700 bg-blue-50/30 dark:bg-slate-800/50 hover:bg-white dark:hover:bg-slate-800 rounded-xl transition-all"
                      >
                        <div className="flex items-center gap-3 min-w-0">
                          <button
                            type="button"
                            onClick={() => setPreviewWorkspace(item)}
                            aria-label={tr("Preview langsung", "Inline preview")}
                            className={`shrink-0 w-10 h-10 rounded-lg flex flex-col items-center justify-center ${badge.cls} hover:ring-2 hover:ring-planetary/40 transition-all cursor-pointer`}
                            title={tr("Preview langsung", "Inline preview")}
                          >
                            <BadgeIcon className="w-4 h-4" />
                            <span className="text-[8px] font-extrabold mt-0.5">
                              {badge.label}
                            </span>
                          </button>
                          <div className="min-w-0">
                            <button
                              type="button"
                              onClick={() => setPreviewWorkspace(item)}
                              className="block text-left max-w-full cursor-pointer"
                            >
                              <p className="text-sm font-bold text-galaxy dark:text-slate-100 truncate hover:text-planetary dark:hover:text-blue-400 transition-colors">
                                {item.name}
                              </p>
                            </button>
                            <p className="text-[10px] text-galaxy/50 dark:text-slate-400 font-bold uppercase tracking-wider mt-0.5">
                              {badge.label}
                              {item.sizeBytes > 0
                                ? ` · ${formatFileSize(item.sizeBytes)}`
                                : ""}
                              {item.isSharedAnyone
                                ? ` · ${tr("Link Viewer Aktif", "Shared Viewer")}`
                                : ""}
                              {item.addedBy?.name ? ` · ${item.addedBy.name}` : ""}
                            </p>
                          </div>
                        </div>
                        <div className="flex items-center gap-2.5 shrink-0">
                          <button
                            type="button"
                            onClick={() => setPreviewWorkspace(item)}
                            className="text-[11px] font-extrabold text-galaxy/70 dark:text-slate-300 hover:text-planetary dark:hover:text-blue-400 cursor-pointer"
                          >
                            {tr("Preview", "Preview")}
                          </button>
                          <a
                            href={item.webViewLink}
                            target="_blank"
                            rel="noopener noreferrer"
                            className="inline-flex items-center gap-1 text-[11px] font-extrabold text-planetary dark:text-blue-400 hover:underline"
                          >
                            {tr("Buka", "Open")} <ExternalLink className="w-3 h-3" />
                          </a>
                          {canEdit &&
                            googleStatus?.connected &&
                            !item.isSharedAnyone && (
                              <button
                                type="button"
                                onClick={() => void handleShareWorkspaceItem(item.id)}
                                disabled={workspaceBusy === `sharing:${item.id}`}
                                aria-label={tr(
                                  "Bagikan link viewer",
                                  "Share viewer link"
                                )}
                                title={tr(
                                  "Izinkan siapa pun dengan link melihat preview",
                                  "Allow anyone with link to view preview"
                                )}
                                className="text-galaxy/50 dark:text-slate-400 hover:text-emerald-600 dark:hover:text-emerald-400 transition-colors cursor-pointer disabled:opacity-50"
                              >
                                {workspaceBusy === `sharing:${item.id}` ? (
                                  <Loader2 className="w-3.5 h-3.5 animate-spin" />
                                ) : (
                                  <Share2 className="w-3.5 h-3.5" />
                                )}
                              </button>
                            )}
                          {canEdit && (
                            <button
                              type="button"
                              onClick={() =>
                                void handleUnlinkWorkspaceItem(item.id, item.name)
                              }
                              disabled={workspaceBusy === `unlink:${item.id}`}
                              aria-label={tr("Lepas dari project", "Unlink from project")}
                              title={tr("Lepas dari project", "Unlink from project")}
                              className="text-galaxy/35 dark:text-slate-500 hover:text-red-500 transition-colors cursor-pointer"
                            >
                              <Trash2 className="w-4 h-4" />
                            </button>
                          )}
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}

              {/* DAFTAR FILE LOKAL / OFFLINE */}
              <div className="space-y-2">
                {project.attachments?.length > 0 && (
                  <p className="text-[10px] font-extrabold uppercase tracking-wider text-galaxy/50 dark:text-slate-400">
                    {tr("File Lokal / Offline (Privat)", "Local / Offline Files (Private)")}
                  </p>
                )}
                {project.attachments?.length === 0 &&
                (!project.workspaceLinks || project.workspaceLinks.length === 0) ? (
                  <div className="py-6 text-center opacity-60">
                    <p className="text-sm font-bold text-galaxy/55 dark:text-slate-400">
                      {tr("Belum ada file.", "No files yet.")}
                    </p>
                    <p className="text-[11px] text-galaxy/45 dark:text-slate-500 mt-1">
                      {canEdit
                        ? tr(
                            "Unggah ke Google Drive (0 beban server), buat Docs/Sheets/Slides, atau simpan file privat offline di lokal.",
                            "Upload directly to Google Drive, create Docs/Sheets/Slides, or keep private files locally offline."
                          )
                        : tr("Belum ada file dari tim.", "No team files yet.")}
                    </p>
                  </div>
                ) : (
                  project.attachments.map((file) => (
                    <div
                      key={file.id}
                      className="flex items-center justify-between gap-3 p-3 border border-venus/50 dark:border-slate-700/70 bg-[#F8F9FB] dark:bg-slate-800/60 hover:bg-white dark:hover:bg-slate-800 rounded-xl group transition-all"
                    >
                      <div className="flex items-center gap-3 min-w-0">
                        <button
                          type="button"
                          onClick={() => setPreviewFile(file)}
                          aria-label={tr(`Preview ${file.name}`, `Preview ${file.name}`)}
                          className="shrink-0 w-10 h-10 rounded-lg overflow-hidden border border-venus/60 dark:border-slate-700 bg-white dark:bg-slate-900 flex items-center justify-center hover:ring-2 hover:ring-planetary/40 transition-all cursor-pointer"
                        >
                          {IMAGE_EXT.includes(extOf(file.name)) ? (
                            // eslint-disable-next-line @next/next/no-img-element
                            <img
                              src={fileUrl(file)}
                              alt={file.name}
                              className="w-full h-full object-cover"
                            />
                          ) : (
                            <span className="text-[10px] font-extrabold text-galaxy/50 dark:text-slate-400 uppercase">
                              {extOf(file.name)}
                            </span>
                          )}
                        </button>
                        <div className="min-w-0">
                          <button
                            type="button"
                            onClick={() => setPreviewFile(file)}
                            className="block text-left max-w-full cursor-pointer"
                          >
                            <p className="text-sm font-bold text-galaxy dark:text-slate-100 truncate hover:text-planetary dark:hover:text-blue-400 transition-colors">
                              {file.name}
                            </p>
                          </button>
                          <p className="text-[10px] text-galaxy/50 dark:text-slate-400 font-bold uppercase tracking-wider mt-0.5">
                            LOCAL · OFFLINE · {formatFileSize(file.size)} ·{" "}
                            {file.uploader?.name || tr("Anggota", "Member")} ·{" "}
                            {new Date(file.createdAt).toLocaleDateString(locale, {
                              day: "numeric",
                              month: "short",
                            })}
                          </p>
                        </div>
                      </div>
                      <div className="flex items-center gap-2.5 shrink-0">
                        {canEdit && googleStatus?.connected && (
                          <button
                            type="button"
                            onClick={() => {
                              setPromoteKeepLocal(true);
                              setPromoteConfirmFile(file);
                            }}
                            disabled={workspaceBusy === `promoting:${file.id}`}
                            className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-emerald-50 dark:bg-emerald-950/50 border border-emerald-200 dark:border-emerald-800 text-emerald-700 dark:text-emerald-300 text-[10px] font-extrabold hover:bg-emerald-100 dark:hover:bg-emerald-900/60 transition-colors cursor-pointer disabled:opacity-50"
                            title={tr(
                              "Unggah salinan atau pindahkan ke Google Drive",
                              "Upload a copy or move to Google Drive"
                            )}
                          >
                            {workspaceBusy === `promoting:${file.id}` ? (
                              <Loader2 className="w-3 h-3 animate-spin" />
                            ) : (
                              <UploadCloud className="w-3 h-3" />
                            )}
                            {tr("Up ke Drive", "Up to Drive")}
                          </button>
                        )}
                        <a
                          href={`/api/file/${file.projectId}/${file.storedName}`}
                          download={file.name}
                          className="text-[11px] font-extrabold text-planetary dark:text-blue-400 hover:underline"
                        >
                          {tr("Unduh", "Download")}
                        </a>
                        {canEdit && (
                          <button
                            type="button"
                            onClick={() => handleDeleteFile(file.id)}
                            aria-label={tr("Hapus file", "Delete file")}
                            className="text-galaxy/35 dark:text-slate-500 hover:text-red-500 transition-colors cursor-pointer"
                          >
                            <Trash2 className="w-4 h-4" />
                          </button>
                        )}
                      </div>
                    </div>
                  ))
                )}
              </div>
            </div>
          </div>

          {/* KOLOM KANAN: NOTES */}
          <div className="bg-white dark:bg-[#111827] rounded-3xl p-6 shadow-sm border border-venus/30 dark:border-slate-800 flex flex-col h-[560px]">
            <div className="flex justify-between items-center mb-5 pb-4 border-b border-venus/30 dark:border-slate-800 shrink-0">
              <h3 className="font-extrabold text-galaxy dark:text-slate-100 flex items-center gap-2 text-lg">
                <StickyNote className="w-5 h-5 text-amber-500" />{" "}
                {tr("Catatan Project", "Project Notes")}
              </h3>
              {canEdit && (
                <button
                  type="button"
                  onClick={() => openNoteModal()}
                  className="px-3 py-1.5 rounded-lg bg-amber-50 dark:bg-amber-950/40 text-amber-700 dark:text-amber-300 font-bold text-sm flex items-center gap-2 hover:bg-amber-100 dark:hover:bg-amber-900/40 transition-colors cursor-pointer"
                >
                  <Plus className="w-4 h-4" /> {tr("Tambah Catatan", "Add Note")}
                </button>
              )}
            </div>
            <div className="flex-1 overflow-y-auto space-y-4 pr-2 custom-scrollbar">
              {project.notes?.length === 0 ? (
                <div className="h-full flex flex-col items-center justify-center opacity-50">
                  <StickyNote className="w-12 h-12 mb-3 text-galaxy/30 dark:text-slate-600" />
                  <p className="text-sm font-bold text-galaxy/50 dark:text-slate-400">
                    {tr("Belum ada catatan.", "No notes yet.")}
                  </p>
                </div>
              ) : (
                project.notes.map((note) => (
                  <div
                    key={note.id}
                    className={`bg-[#FFFDF7] dark:bg-amber-950/20 border border-amber-200/60 dark:border-amber-900/50 p-4 rounded-2xl relative group hover:shadow-sm transition-all ${
                      isPending ? "opacity-50" : ""
                    }`}
                  >
                    <div className="absolute top-3 right-3 flex items-center gap-2 opacity-0 group-hover:opacity-100 focus-within:opacity-100 transition-opacity">
                      {canEdit && (
                        <>
                          <button
                            type="button"
                            onClick={() => openNoteModal(note)}
                            aria-label={tr("Edit catatan", "Edit note")}
                            className="text-amber-900/40 dark:text-amber-300/60 hover:text-planetary dark:hover:text-blue-400 cursor-pointer"
                          >
                            <Edit className="w-4 h-4" />
                          </button>
                          <button
                            type="button"
                            onClick={() => handleDeleteNote(note.id)}
                            aria-label={tr("Hapus catatan", "Delete note")}
                            className="text-amber-900/40 dark:text-amber-300/60 hover:text-red-500 cursor-pointer"
                          >
                            <Trash2 className="w-4 h-4" />
                          </button>
                        </>
                      )}
                    </div>
                    <h4 className="font-bold text-amber-950 dark:text-amber-200 text-sm mb-2 pr-12">
                      {note.title}
                    </h4>
                    <div className="space-y-1">
                      {renderProjectNoteContent(
                        note.content || "",
                        note.title || tr("Gambar catatan", "Note image")
                      )}
                    </div>
                  </div>
                ))
              )}
            </div>
          </div>
        </div>
      )}

      {/* ================= TAB: KANBAN ================= */}
      {activeTab === "kanban" && (
        <div className="pb-10">
          <ProjectKanbanBoard
            tasks={project.tasks}
            stages={project.stages}
            projectId={project.id}
            canEdit={canEdit}
            onSelectTask={(t) => setSelectedTaskId(t.id)}
            onUpdated={() => fetchProjectDetail(false)}
            onAddTask={(wf) => openTaskModal(null, wf ?? "TODO")}
          />
        </div>
      )}

      {/* ================= TAB: TABLE ================= */}
      {activeTab === "table" && (
        <div className="pb-10">
          <ProjectTableView
            tasks={project.tasks}
            members={allMembers}
            canEdit={canEdit}
            onSelectTask={(t) => setSelectedTaskId(t.id)}
            onUpdated={() => fetchProjectDetail(false)}
          />
        </div>
      )}

      {/* ================= TAB: TIMELINE ================= */}
      {activeTab === "timeline" && (
        <div className="pb-10">
          <ProjectTimelineView
            projectId={project.id}
            tasks={project.tasks}
            milestones={project.milestones}
            canEdit={canEdit}
            onSelectTask={(t) => setSelectedTaskId(t.id)}
            onUpdated={() => fetchProjectDetail(false)}
          />
        </div>
      )}

      {/* ================= TAB: FINANCE & BUDGET (PM-07) ================= */}
      {activeTab === "finance" && (
        <div className="space-y-6 pb-10">
          {/* KPI Grid */}
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
            <div className="rounded-2xl border border-venus/40 dark:border-slate-800 bg-white dark:bg-[#111827] p-4">
              <p className="text-[11px] font-extrabold uppercase tracking-wider text-galaxy/50 dark:text-slate-400">
                {tr("Total Pemasukan", "Total Income")}
              </p>
              <p className="text-xl font-black text-emerald-600 dark:text-emerald-400 mt-1">
                Rp {(profitability?.totalIncome ?? 0).toLocaleString(locale)}
              </p>
            </div>
            <div className="rounded-2xl border border-venus/40 dark:border-slate-800 bg-white dark:bg-[#111827] p-4">
              <p className="text-[11px] font-extrabold uppercase tracking-wider text-galaxy/50 dark:text-slate-400">
                {tr("Total Pengeluaran", "Total Expense")}
              </p>
              <p className="text-xl font-black text-red-600 dark:text-red-400 mt-1">
                Rp {(profitability?.totalExpense ?? 0).toLocaleString(locale)}
              </p>
            </div>
            <div className="rounded-2xl border border-venus/40 dark:border-slate-800 bg-white dark:bg-[#111827] p-4">
              <p className="text-[11px] font-extrabold uppercase tracking-wider text-galaxy/50 dark:text-slate-400">
                {tr("Jam Kerja & Biaya Tim", "Logged Hours & Labor")}
              </p>
              <p className="text-xl font-black text-indigo-600 dark:text-indigo-400 mt-1">
                {profitability?.loggedHours ?? 0} {tr("jam", "hrs")}
              </p>
              <p className="text-xs font-bold text-galaxy/55 dark:text-slate-400 mt-0.5">
                {tr("Biaya:", "Labor:")} Rp{" "}
                {(profitability?.laborCost ?? 0).toLocaleString(locale)}
              </p>
            </div>
            <div className="rounded-2xl border border-venus/40 dark:border-slate-800 bg-white dark:bg-[#111827] p-4">
              <p className="text-[11px] font-extrabold uppercase tracking-wider text-galaxy/50 dark:text-slate-400">
                {tr("Sisa Anggaran & Laba Bersih", "Budget Remaining & Net Profit")}
              </p>
              <p
                className={`text-xl font-black mt-1 ${
                  (profitability?.budgetRemaining ?? 0) >= 0
                    ? "text-emerald-600 dark:text-emerald-400"
                    : "text-red-600 dark:text-red-400"
                }`}
              >
                Rp {(profitability?.budgetRemaining ?? 0).toLocaleString(locale)}
              </p>
              <p className="text-xs font-bold text-galaxy/60 dark:text-slate-400 mt-0.5">
                {tr("Laba bersih:", "Net profit:")}{" "}
                <span
                  className={
                    (profitability?.netProfit ?? 0) >= 0
                      ? "text-emerald-600 dark:text-emerald-400"
                      : "text-red-600 dark:text-red-400"
                  }
                >
                  {(profitability?.netProfit ?? 0) >= 0 ? "+" : "-"}Rp{" "}
                  {Math.abs(profitability?.netProfit ?? 0).toLocaleString(locale)}
                </span>
              </p>
            </div>
          </div>

          {/* Budget & Hourly Rate Settings */}
          <form
            onSubmit={handleSaveBudgetMeta}
            className="rounded-3xl border border-venus/40 dark:border-slate-800 bg-white dark:bg-[#111827] p-6 space-y-4"
          >
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div>
                <h3 className="font-extrabold text-galaxy dark:text-slate-100 text-base">
                  {tr("Konfigurasi Anggaran & Tarif Per Jam", "Budget & Hourly Rate Settings")}
                </h3>
                <p className="text-xs text-galaxy/55 dark:text-slate-400">
                  {tr(
                    "Digunakan untuk menghitung biaya kerja otomatis dari catatan waktu fokus tim.",
                    "Used to calculate labor cost automatically from team time logs."
                  )}
                </p>
              </div>
              {profitLoading && (
                <Loader2 className="w-4 h-4 animate-spin text-planetary dark:text-blue-400" />
              )}
            </div>

            {budgetMsg && (
              <p className="text-xs font-bold text-planetary dark:text-blue-300 bg-blue-50 dark:bg-blue-950/40 px-3 py-2 rounded-xl">
                {budgetMsg}
              </p>
            )}

            <div className="grid grid-cols-1 sm:grid-cols-3 gap-4 items-end">
              <div>
                <label className="block text-xs font-bold text-galaxy/75 dark:text-slate-300 mb-1">
                  {tr("Anggaran Project (Rp)", "Project Budget (Rp)")}
                </label>
                <input
                  type="number"
                  min={0}
                  value={budgetInput}
                  onChange={(e) => setBudgetInput(e.target.value)}
                  disabled={!canEdit}
                  className="w-full rounded-xl border border-venus/50 dark:border-slate-700 bg-[#F8F9FB] dark:bg-slate-800 px-3.5 py-2.5 text-sm font-bold text-galaxy dark:text-slate-100 disabled:opacity-60"
                />
              </div>
              <div>
                <label className="block text-xs font-bold text-galaxy/75 dark:text-slate-300 mb-1">
                  {tr("Tarif per Jam (Rp/jam)", "Hourly Rate (Rp/hr)")}
                </label>
                <input
                  type="number"
                  min={0}
                  value={hourlyRateInput}
                  onChange={(e) => setHourlyRateInput(e.target.value)}
                  disabled={!canEdit}
                  className="w-full rounded-xl border border-venus/50 dark:border-slate-700 bg-[#F8F9FB] dark:bg-slate-800 px-3.5 py-2.5 text-sm font-bold text-galaxy dark:text-slate-100 disabled:opacity-60"
                />
              </div>
              {canEdit && (
                <button
                  type="submit"
                  disabled={savingBudget}
                  className="inline-flex items-center justify-center gap-2 px-5 py-2.5 rounded-xl bg-planetary dark:bg-blue-600 text-white text-sm font-bold hover:bg-galaxy dark:hover:bg-blue-500 transition-colors disabled:opacity-50 cursor-pointer"
                >
                  {savingBudget ? (
                    <Loader2 className="w-4 h-4 animate-spin" />
                  ) : (
                    <Save className="w-4 h-4" />
                  )}
                  {tr("Simpan Anggaran", "Save Budget")}
                </button>
              )}
            </div>
          </form>

          {/* Recent Finance Entries & Quick Add */}
          <div className="bg-white dark:bg-[#111827] rounded-3xl p-6 shadow-sm border border-venus/30 dark:border-slate-800">
            <div className="flex justify-between items-center mb-4 pb-4 border-b border-venus/30 dark:border-slate-800">
              <h3 className="font-extrabold text-galaxy dark:text-slate-100">
                {tr("Transaksi Keuangan Project", "Project Finance Entries")}
              </h3>
              <span
                className={`text-sm font-extrabold ${
                  totalUang >= 0
                    ? "text-emerald-600 dark:text-emerald-400"
                    : "text-red-600 dark:text-red-400"
                }`}
              >
                {totalUang >= 0 ? "+" : "-"}Rp{" "}
                {Math.abs(totalUang).toLocaleString(locale)}
              </span>
            </div>

            <div className="space-y-2 mb-5 max-h-72 overflow-auto custom-scrollbar">
              {financeItems.length === 0 ? (
                <p className="text-xs text-galaxy/45 dark:text-slate-500 py-6 text-center">
                  {tr(
                    "Belum ada catatan uang untuk project ini.",
                    "No finance entries for this project yet."
                  )}
                </p>
              ) : (
                financeItems.map((r) => (
                  <div
                    key={r.id}
                    className="flex items-center gap-3 p-3 rounded-xl bg-[#F8F9FB] dark:bg-slate-800/70 border border-venus/30 dark:border-slate-700/60"
                  >
                    <span
                      className={`text-[10px] font-extrabold px-2 py-1 rounded-lg ${
                        r.type === "IN"
                          ? "bg-emerald-100 dark:bg-emerald-950/60 text-emerald-700 dark:text-emerald-300"
                          : "bg-red-50 dark:bg-red-950/60 text-red-600 dark:text-red-300"
                      }`}
                    >
                      {r.type === "IN" ? tr("MASUK", "IN") : tr("KELUAR", "OUT")}
                    </span>
                    <div className="flex-1 min-w-0">
                      <p className="text-xs font-bold text-galaxy dark:text-slate-100 truncate">
                        {r.description || "-"}
                      </p>
                      <p className="text-[10px] text-galaxy/45 dark:text-slate-500">
                        {new Date(r.date).toLocaleDateString(locale, {
                          day: "numeric",
                          month: "short",
                          year: "numeric",
                        })}
                        {r.user?.name ? ` · ${r.user.name}` : ""}
                      </p>
                    </div>
                    <span className="text-xs font-extrabold text-galaxy/80 dark:text-slate-200 whitespace-nowrap">
                      Rp {r.amount.toLocaleString(locale)}
                    </span>
                    {canEdit && (
                      <button
                        type="button"
                        disabled={financeBusy}
                        onClick={() => void hapusUang(r.id)}
                        aria-label={tr("Hapus transaksi", "Delete entry")}
                        className="text-galaxy/35 dark:text-slate-500 hover:text-red-500 cursor-pointer"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    )}
                  </div>
                ))
              )}
            </div>

            {canEdit && (
              <div className="flex flex-wrap gap-2 items-center">
                <select
                  value={uangForm.type}
                  onChange={(e) =>
                    setUangForm({ ...uangForm, type: e.target.value })
                  }
                  aria-label={tr("Jenis transaksi", "Transaction type")}
                  className="px-3 py-2.5 rounded-xl border border-venus/50 dark:border-slate-700 text-xs font-bold text-galaxy dark:text-slate-100 bg-white dark:bg-slate-800"
                >
                  <option value="OUT">{tr("Keluar", "Expense")}</option>
                  <option value="IN">{tr("Masuk", "Income")}</option>
                </select>
                <input
                  value={uangForm.amount}
                  onChange={(e) =>
                    setUangForm({ ...uangForm, amount: e.target.value })
                  }
                  placeholder={tr("Nominal (Rp)", "Amount")}
                  inputMode="numeric"
                  className="flex-1 min-w-[120px] px-3 py-2.5 rounded-xl border border-venus/50 dark:border-slate-700 text-xs text-galaxy dark:text-slate-100 bg-white dark:bg-slate-800"
                />
                <input
                  value={uangForm.description}
                  onChange={(e) =>
                    setUangForm({ ...uangForm, description: e.target.value })
                  }
                  placeholder={tr("Keterangan", "Description")}
                  className="flex-[2] min-w-[160px] px-3 py-2.5 rounded-xl border border-venus/50 dark:border-slate-700 text-xs text-galaxy dark:text-slate-100 bg-white dark:bg-slate-800"
                />
                <button
                  type="button"
                  disabled={financeBusy}
                  onClick={() => void simpanUang()}
                  className="px-4 py-2.5 rounded-xl bg-planetary dark:bg-blue-600 text-white text-xs font-extrabold hover:bg-galaxy dark:hover:bg-blue-500 disabled:opacity-50 cursor-pointer"
                >
                  {tr("Tambah", "Add")}
                </button>
              </div>
            )}

            <Link
              href="/dashboard/keuangan"
              className="inline-block mt-4 text-[11px] font-bold text-planetary dark:text-blue-400 hover:underline"
            >
              {tr("Buka halaman Keuangan lengkap →", "Open full Finance page →")}
            </Link>
          </div>
        </div>
      )}

      {/* ================= TAB: RULES & ACTIVITY (PM-03, PM-09) ================= */}
      {activeTab === "rules" && (
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-6 pb-10">
          {/* Automation Rules */}
          <div className="rounded-3xl border border-venus/40 dark:border-slate-800 bg-white dark:bg-[#111827] p-6 space-y-5">
            <div>
              <h3 className="font-extrabold text-galaxy dark:text-slate-100 text-base flex items-center gap-2">
                <Zap className="w-5 h-5 text-amber-500" />
                {tr("Aturan Otomasi Project", "Project Automation Rules")}
              </h3>
              <p className="text-xs text-galaxy/55 dark:text-slate-400 mt-0.5">
                {tr(
                  "Jalankan aksi otomatis saat tugas dibuat, selesai, atau berubah status.",
                  "Trigger automatic actions when tasks are created, completed, or change state."
                )}
              </p>
            </div>

            {ruleError && (
              <p className="text-xs font-bold text-red-600 dark:text-red-400 bg-red-50 dark:bg-red-950/40 px-3 py-2 rounded-xl">
                {ruleError}
              </p>
            )}

            {canEdit && (
              <form
                onSubmit={handleCreateRule}
                className="p-4 rounded-2xl border border-venus/40 dark:border-slate-700 bg-[#F8F9FB] dark:bg-slate-800/60 space-y-3"
              >
                <input
                  type="text"
                  required
                  value={ruleForm.name}
                  onChange={(e) =>
                    setRuleForm({ ...ruleForm, name: e.target.value })
                  }
                  placeholder={tr(
                    "Nama aturan (misal: Notifikasi pemilik saat selesai)",
                    "Rule name (e.g. Notify owner on completion)"
                  )}
                  className="w-full rounded-xl border border-venus/50 dark:border-slate-700 bg-white dark:bg-slate-900 px-3 py-2 text-xs font-semibold text-galaxy dark:text-slate-100"
                />
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                  <div>
                    <label className="block text-[10px] font-extrabold uppercase text-galaxy/55 dark:text-slate-400 mb-1">
                      {tr("Pemicu (Trigger)", "Trigger")}
                    </label>
                    <select
                      value={ruleForm.triggerType}
                      onChange={(e) =>
                        setRuleForm({ ...ruleForm, triggerType: e.target.value })
                      }
                      className="w-full rounded-xl border border-venus/50 dark:border-slate-700 bg-white dark:bg-slate-900 px-2.5 py-2 text-xs font-bold text-galaxy dark:text-slate-100"
                    >
                      <option value="TASK_CREATED">
                        {tr("Tugas Dibuat (TASK_CREATED)", "Task Created (TASK_CREATED)")}
                      </option>
                      <option value="TASK_DONE">
                        {tr("Tugas Selesai (TASK_DONE)", "Task Done (TASK_DONE)")}
                      </option>
                      <option value="SUBTASK_DONE">
                        {tr("Semua Subtugas Selesai (ALL_SUBTASKS_DONE)", "All Subtasks Done (SUBTASK_DONE)")}
                      </option>
                      <option value="WORKFLOW_CHANGED">
                        {tr("Status Berubah (STATE_CHANGED)", "State Changed (WORKFLOW_CHANGED)")}
                      </option>
                      <option value="QUADRANT_CHANGED">
                        {tr("Kuadran Berubah (QUADRANT_CHANGED)", "Quadrant Changed (QUADRANT_CHANGED)")}
                      </option>
                    </select>
                  </div>
                  <div>
                    <label className="block text-[10px] font-extrabold uppercase text-galaxy/55 dark:text-slate-400 mb-1">
                      {tr("Aksi (Action)", "Action")}
                    </label>
                    <select
                      value={ruleForm.actionType}
                      onChange={(e) =>
                        setRuleForm({ ...ruleForm, actionType: e.target.value })
                      }
                      className="w-full rounded-xl border border-venus/50 dark:border-slate-700 bg-white dark:bg-slate-900 px-2.5 py-2 text-xs font-bold text-galaxy dark:text-slate-100"
                    >
                      <option value="SET_QUADRANT_Q1">
                        {tr("Set ke Q1 (SET_QUADRANT_Q1)", "Set Quadrant Q1 (SET_QUADRANT_Q1)")}
                      </option>
                      <option value="MOVE_TO_REVIEW">
                        {tr("Pindah ke Review (MOVE_TO_REVIEW)", "Move to Review (MOVE_TO_REVIEW)")}
                      </option>
                      <option value="NOTIFY_OWNER">
                        {tr("Notifikasi Pemilik (NOTIFY_OWNER)", "Notify Owner (NOTIFY_OWNER)")}
                      </option>
                      <option value="COMPLETE_PARENT">
                        {tr("Selesaikan Induk (COMPLETE_PARENT)", "Complete Parent (COMPLETE_PARENT)")}
                      </option>
                    </select>
                  </div>
                </div>
                <button
                  type="submit"
                  disabled={ruleBusy || !ruleForm.name.trim()}
                  className="w-full py-2.5 rounded-xl bg-amber-500 hover:bg-amber-600 text-white text-xs font-extrabold transition-colors flex items-center justify-center gap-1.5 disabled:opacity-50 cursor-pointer"
                >
                  {ruleBusy ? (
                    <Loader2 className="w-3.5 h-3.5 animate-spin" />
                  ) : (
                    <Plus className="w-3.5 h-3.5" />
                  )}
                  {tr("Tambah Aturan", "Create Rule")}
                </button>
              </form>
            )}

            <div className="space-y-2.5">
              {project.rules.length === 0 ? (
                <p className="text-xs text-galaxy/45 dark:text-slate-500 py-6 text-center">
                  {tr("Belum ada aturan otomasi.", "No automation rules configured yet.")}
                </p>
              ) : (
                project.rules.map((rule) => (
                  <div
                    key={rule.id}
                    className="flex items-center justify-between gap-3 p-3.5 rounded-2xl border border-venus/40 dark:border-slate-700/70 bg-[#F8F9FB] dark:bg-slate-800/60"
                  >
                    <div className="min-w-0">
                      <p className="text-xs font-extrabold text-galaxy dark:text-slate-100 truncate">
                        {rule.name}
                      </p>
                      <div className="flex flex-wrap items-center gap-1.5 mt-1">
                        <span className="text-[10px] font-bold px-2 py-0.5 rounded bg-blue-100 dark:bg-blue-950/60 text-blue-700 dark:text-blue-300">
                          {rule.triggerType}
                        </span>
                        <span className="text-[10px] font-bold text-galaxy/40 dark:text-slate-500">
                          →
                        </span>
                        <span className="text-[10px] font-bold px-2 py-0.5 rounded bg-purple-100 dark:bg-purple-950/60 text-purple-700 dark:text-purple-300">
                          {rule.actionType}
                        </span>
                      </div>
                    </div>
                    {canEdit && (
                      <div className="flex items-center gap-2 shrink-0">
                        <button
                          type="button"
                          disabled={ruleBusy}
                          onClick={() => void handleToggleRule(rule.id)}
                          className={`px-2.5 py-1 rounded-lg text-[10px] font-extrabold cursor-pointer transition-colors ${
                            rule.enabled
                              ? "bg-emerald-100 dark:bg-emerald-950/60 text-emerald-700 dark:text-emerald-300"
                              : "bg-slate-200 dark:bg-slate-700 text-slate-600 dark:text-slate-300"
                          }`}
                        >
                          {rule.enabled ? tr("AKTIF", "ON") : tr("NONAKTIF", "OFF")}
                        </button>
                        <button
                          type="button"
                          disabled={ruleBusy}
                          onClick={() => void handleDeleteRule(rule.id)}
                          aria-label={tr("Hapus aturan", "Delete rule")}
                          className="text-galaxy/35 dark:text-slate-500 hover:text-red-500 cursor-pointer"
                        >
                          <Trash2 className="w-4 h-4" />
                        </button>
                      </div>
                    )}
                  </div>
                ))
              )}
            </div>
          </div>

          {/* Activity Log Timeline */}
          <div className="rounded-3xl border border-venus/40 dark:border-slate-800 bg-white dark:bg-[#111827] p-6 flex flex-col max-h-[600px]">
            <div className="flex items-center justify-between gap-2 pb-4 mb-4 border-b border-venus/30 dark:border-slate-800 shrink-0">
              <h3 className="font-extrabold text-galaxy dark:text-slate-100 text-base flex items-center gap-2">
                <Activity className="w-5 h-5 text-planetary dark:text-blue-400" />
                {tr("Log Aktivitas Project", "Project Activity Timeline")}
              </h3>
              <button
                type="button"
                disabled={activityRefreshing}
                onClick={() => void handleRefreshActivity()}
                aria-label={tr("Muat ulang log aktivitas", "Refresh activity log")}
                className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg border border-venus/50 dark:border-slate-700 text-xs font-bold text-galaxy/70 dark:text-slate-300 hover:border-planetary dark:hover:border-blue-400 cursor-pointer"
              >
                <RefreshCw
                  className={`w-3.5 h-3.5 ${activityRefreshing ? "animate-spin" : ""}`}
                />
                {tr("Segarkan", "Refresh")}
              </button>
            </div>

            <div className="flex-1 overflow-y-auto space-y-3 pr-1 custom-scrollbar">
              {project.activityLogs.length === 0 ? (
                <p className="text-xs text-galaxy/45 dark:text-slate-500 py-8 text-center">
                  {tr("Belum ada aktivitas tercatat.", "No activity recorded yet.")}
                </p>
              ) : (
                project.activityLogs.map((log) => (
                  <div
                    key={log.id}
                    className="flex items-start gap-3 p-3 rounded-xl bg-[#F8F9FB] dark:bg-slate-800/60 border border-venus/30 dark:border-slate-700/60"
                  >
                    <span className="w-7 h-7 rounded-full bg-planetary/15 dark:bg-blue-900/60 text-planetary dark:text-blue-300 text-[11px] font-extrabold inline-flex items-center justify-center shrink-0">
                      {(log.user?.name || "S").charAt(0).toUpperCase()}
                    </span>
                    <div className="min-w-0 flex-1">
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <span className="text-xs font-extrabold text-galaxy dark:text-slate-100">
                          {log.user?.name || tr("Sistem", "System")}
                        </span>
                        <span className="text-[10px] font-bold text-galaxy/45 dark:text-slate-500">
                          {new Date(log.createdAt).toLocaleString(locale, {
                            day: "numeric",
                            month: "short",
                            hour: "2-digit",
                            minute: "2-digit",
                          })}
                        </span>
                      </div>
                      <span className="inline-block text-[9px] font-extrabold uppercase tracking-wider px-1.5 py-0.5 rounded bg-venus/35 dark:bg-slate-700 text-galaxy/70 dark:text-slate-300 mt-1">
                        {log.action}
                      </span>
                      <p className="text-xs text-galaxy/75 dark:text-slate-300 mt-1 leading-relaxed">
                        {log.detail}
                      </p>
                    </div>
                  </div>
                ))
              )}
            </div>
          </div>
        </div>
      )}

      {/* ================= TASK DETAIL DRAWER ================= */}
      <TaskDetailDrawer
        task={selectedTask}
        isOpen={Boolean(selectedTask)}
        onClose={() => setSelectedTaskId(null)}
        onUpdated={async () => {
          await fetchProjectDetail(false);
          await fetchProfitability();
        }}
        members={allMembers}
        milestones={project.milestones}
        stages={project.stages}
        siblingTasks={project.tasks}
        canEdit={canEdit}
      />

      {/* ================= MODALS (ALL with Escape + Backdrop + Dark Mode) ================= */}
      {/* 1. MODAL TASK */}
      {isTaskModalOpen && (
        <div
          className="fixed inset-0 bg-galaxy/50 dark:bg-black/75 backdrop-blur-sm flex items-center justify-center z-[100] p-4"
          onClick={() => setIsTaskModalOpen(false)}
          role="dialog"
          aria-modal="true"
          aria-label={editingTaskId ? tr("Edit Tugas", "Edit Task") : tr("Tambah Tugas", "Add Task")}
        >
          <div
            className="bg-white dark:bg-[#111827] border border-venus/40 dark:border-slate-800 w-full max-w-sm rounded-3xl shadow-2xl overflow-hidden relative pt-10 pb-6 px-8"
            onClick={(e) => e.stopPropagation()}
          >
            <button
              type="button"
              onClick={() => setIsTaskModalOpen(false)}
              aria-label={tr("Tutup modal tugas", "Close task modal")}
              className="absolute top-5 right-5 text-galaxy/40 dark:text-slate-400 hover:text-red-500 cursor-pointer"
            >
              <X className="w-5 h-5" />
            </button>
            <h3 className="font-extrabold text-galaxy dark:text-slate-100 text-lg text-center mb-6">
              {editingTaskId
                ? tr("Edit Tugas", "Edit Task")
                : tr("Tambah Tugas ke Project", "Add Task to Project")}
            </h3>
            <form onSubmit={handleSaveTask} className="space-y-4">
              <div>
                <label className="block text-xs font-bold text-galaxy/75 dark:text-slate-300 mb-1.5 text-center">
                  {tr("Nama Tugas", "Task Name")}
                </label>
                <input
                  type="text"
                  autoFocus
                  required
                  value={taskForm.title}
                  onChange={(e) =>
                    setTaskForm({ ...taskForm, title: e.target.value })
                  }
                  className="w-full bg-white dark:bg-slate-800 border border-venus/50 dark:border-slate-700 rounded-xl px-4 py-3 text-sm text-galaxy dark:text-slate-100 focus:ring-2 focus:ring-planetary/50 focus:outline-none text-center font-medium"
                />
              </div>

              <div>
                <label className="block text-xs font-bold text-galaxy/75 dark:text-slate-300 mb-1.5 text-center">
                  {tr("Ditugaskan ke", "Assigned to")}
                </label>
                <select
                  value={taskForm.assigneeId}
                  onChange={(e) =>
                    setTaskForm({ ...taskForm, assigneeId: e.target.value })
                  }
                  className="w-full bg-white dark:bg-slate-800 border border-venus/50 dark:border-slate-700 rounded-xl px-4 py-3 text-sm text-galaxy dark:text-slate-100 focus:ring-2 focus:ring-planetary/50 focus:outline-none text-center"
                >
                  <option value="">
                    {tr("-- belum ditugaskan --", "-- unassigned --")}
                  </option>
                  {allMembers.map((u) => (
                    <option key={u.id} value={u.id}>
                      {u.name || tr("Anggota", "Member")}
                    </option>
                  ))}
                </select>
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-bold text-galaxy/75 dark:text-slate-300 mb-1.5 text-center">
                    {tr("Tenggat", "Deadline")}
                  </label>
                  <input
                    type="date"
                    value={taskForm.dueDate}
                    onChange={(e) =>
                      setTaskForm({ ...taskForm, dueDate: e.target.value })
                    }
                    className="w-full bg-white dark:bg-slate-800 border border-venus/50 dark:border-slate-700 rounded-xl px-3 py-3 text-sm text-galaxy dark:text-slate-100 focus:ring-2 focus:ring-planetary/50 focus:outline-none text-center"
                  />
                </div>
                <div>
                  <label className="block text-xs font-bold text-galaxy/75 dark:text-slate-300 mb-1.5 text-center">
                    {tr("Kuadran", "Quadrant")}
                  </label>
                  <select
                    value={taskForm.quad}
                    onChange={(e) =>
                      setTaskForm({ ...taskForm, quad: e.target.value })
                    }
                    className="w-full bg-white dark:bg-slate-800 border border-venus/50 dark:border-slate-700 rounded-xl px-3 py-3 text-sm text-galaxy dark:text-slate-100 focus:ring-2 focus:ring-planetary/50 focus:outline-none text-center font-bold"
                  >
                    <option value="Q1">Q1</option>
                    <option value="Q2">Q2</option>
                    <option value="Q3">Q3</option>
                    <option value="Q4">Q4</option>
                  </select>
                </div>
              </div>

              <div className="pt-2">
                <button
                  type="submit"
                  disabled={isPending}
                  className="w-full bg-planetary dark:bg-blue-600 text-white py-3.5 rounded-xl font-bold text-sm hover:bg-galaxy dark:hover:bg-blue-500 transition-colors shadow-md flex items-center justify-center cursor-pointer"
                >
                  {isPending ? (
                    <Loader2 className="w-5 h-5 mr-2 animate-spin" />
                  ) : null}
                  {editingTaskId
                    ? tr("Simpan Perubahan", "Save Changes")
                    : tr("Simpan Tugas", "Save Task")}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* 2. MODAL NOTE */}
      {isNoteModalOpen && (
        <div
          className="fixed inset-0 bg-galaxy/50 dark:bg-black/75 backdrop-blur-sm flex items-center justify-center z-[100] p-4"
          onClick={() => setIsNoteModalOpen(false)}
          role="dialog"
          aria-modal="true"
          aria-label={editingNoteId ? tr("Edit Catatan", "Edit Note") : tr("Tambah Catatan", "Add Note")}
        >
          <div
            className="bg-white dark:bg-[#111827] border border-venus/40 dark:border-slate-800 w-full max-w-md max-h-[90vh] overflow-y-auto custom-scrollbar rounded-3xl shadow-2xl relative pt-10 pb-6 px-8"
            onClick={(e) => e.stopPropagation()}
          >
            <button
              type="button"
              onClick={() => setIsNoteModalOpen(false)}
              aria-label={tr("Tutup modal catatan", "Close note modal")}
              className="absolute top-5 right-5 text-galaxy/40 dark:text-slate-400 hover:text-red-500 cursor-pointer"
            >
              <X className="w-5 h-5" />
            </button>
            <h3 className="font-extrabold text-galaxy dark:text-slate-100 text-lg text-center mb-6">
              {editingNoteId
                ? tr("Edit Catatan", "Edit Note")
                : tr("Tambah Catatan Project", "Add Project Note")}
            </h3>
            <form onSubmit={handleSaveNote} className="space-y-4">
              <div>
                <label className="block text-xs font-bold text-galaxy/75 dark:text-slate-300 mb-1.5">
                  {tr("Judul Catatan", "Note Title")}
                </label>
                <input
                  type="text"
                  autoFocus
                  required
                  value={noteForm.title}
                  onChange={(e) =>
                    setNoteForm({ ...noteForm, title: e.target.value })
                  }
                  placeholder={tr("Contoh: Hasil Meeting UX", "e.g. UX Meeting Notes")}
                  className="w-full bg-amber-50/30 dark:bg-slate-800 border border-amber-200/60 dark:border-slate-700 rounded-xl px-4 py-3 text-sm focus:ring-2 focus:ring-amber-400/50 focus:outline-none font-medium text-amber-950 dark:text-slate-100"
                />
              </div>
              <div>
                <label className="block text-xs font-bold text-galaxy/75 dark:text-slate-300 mb-1.5">
                  {tr("Isi Catatan", "Note Content")}
                </label>
                <textarea
                  required={noteImages.length === 0}
                  rows={4}
                  value={noteForm.content}
                  onChange={(e) =>
                    setNoteForm({ ...noteForm, content: e.target.value })
                  }
                  placeholder={tr(
                    "Tulis ide atau detail rapat di sini...",
                    "Write ideas or meeting details here..."
                  )}
                  className="w-full bg-amber-50/30 dark:bg-slate-800 border border-amber-200/60 dark:border-slate-700 rounded-xl px-4 py-3 text-sm focus:ring-2 focus:ring-amber-400/50 focus:outline-none text-amber-950 dark:text-slate-100 resize-none custom-scrollbar"
                />
              </div>
              <div>
                <div className="flex items-center justify-between mb-1.5">
                  <label className="block text-xs font-bold text-galaxy/75 dark:text-slate-300">
                    {tr("Lampiran Gambar", "Image Attachments")}
                    {noteImages.length > 0 ? ` (${noteImages.length})` : ""}
                  </label>
                  <input
                    ref={noteImgInputRef}
                    type="file"
                    accept="image/*"
                    className="hidden"
                    onChange={(e) => {
                      void handleUploadNoteImage(e.target.files?.[0]);
                      e.target.value = "";
                    }}
                  />
                  <button
                    type="button"
                    disabled={isUploadingNoteImg}
                    onClick={() => noteImgInputRef.current?.click()}
                    className="inline-flex items-center gap-1 text-[11px] font-bold text-planetary dark:text-blue-400 hover:underline cursor-pointer disabled:opacity-50"
                  >
                    {isUploadingNoteImg ? (
                      <Loader2 className="w-3 h-3 animate-spin" />
                    ) : (
                      <ImagePlus className="w-3 h-3" />
                    )}
                    {tr("Sisipkan gambar", "Insert image")}
                  </button>
                </div>
                {noteImages.length > 0 && (
                  <div className="grid grid-cols-3 gap-2">
                    {noteImages.map((src, idx) => (
                      <div
                        key={`${src}-${idx}`}
                        className="relative aspect-video rounded-xl overflow-hidden border border-amber-200 dark:border-amber-800"
                      >
                        {/* eslint-disable-next-line @next/next/no-img-element */}
                        <img
                          src={src}
                          alt={tr("Lampiran catatan", "Note attachment")}
                          className="w-full h-full object-cover"
                        />
                        <button
                          type="button"
                          onClick={() =>
                            setNoteImages((prev) => prev.filter((_, i) => i !== idx))
                          }
                          className="absolute top-1 right-1 w-5 h-5 rounded-full bg-black/65 hover:bg-red-600 text-white flex items-center justify-center cursor-pointer"
                          aria-label={tr("Hapus gambar", "Remove image")}
                        >
                          <X className="w-3 h-3" />
                        </button>
                      </div>
                    ))}
                  </div>
                )}
              </div>
              <div className="pt-2">
                <button
                  type="submit"
                  disabled={isPending}
                  className="w-full bg-amber-500 text-white py-3.5 rounded-xl font-bold text-sm hover:bg-amber-600 transition-colors shadow-md flex items-center justify-center cursor-pointer"
                >
                  {isPending ? (
                    <Loader2 className="w-5 h-5 mr-2 animate-spin" />
                  ) : null}
                  {editingNoteId
                    ? tr("Update Catatan", "Update Note")
                    : tr("Simpan Catatan", "Save Note")}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* 3. MODAL INVITE / ADD MEMBER (PM-08: Unregistered Email Invite Link + Direct Add) */}
      {isMemberModalOpen && (
        <div
          className="fixed inset-0 bg-galaxy/50 dark:bg-black/75 backdrop-blur-sm flex items-center justify-center z-[100] p-4"
          onClick={() => setIsMemberModalOpen(false)}
          role="dialog"
          aria-modal="true"
          aria-label={tr("Undang Anggota", "Invite Member")}
        >
          <div
            className="bg-white dark:bg-[#111827] border border-venus/40 dark:border-slate-800 w-full max-w-md rounded-3xl shadow-2xl overflow-hidden relative pt-10 pb-6 px-7"
            onClick={(e) => e.stopPropagation()}
          >
            <button
              type="button"
              onClick={() => setIsMemberModalOpen(false)}
              aria-label={tr("Tutup modal undangan", "Close invite modal")}
              className="absolute top-5 right-5 text-galaxy/40 dark:text-slate-400 hover:text-red-500 cursor-pointer"
            >
              <X className="w-5 h-5" />
            </button>
            <h3 className="font-extrabold text-galaxy dark:text-slate-100 text-lg text-center mb-1">
              {tr("Undang Anggota", "Invite Member")}
            </h3>
            <p className="text-center text-xs text-galaxy/55 dark:text-slate-400 mb-4">
              {tr(
                "Buat tautan undangan (bisa untuk email belum terdaftar) atau tambahkan langsung akun LockIn.",
                "Generate an invite link (works for unregistered emails) or add an existing LockIn user."
              )}
            </p>

            <div className="grid grid-cols-2 gap-1.5 p-1 rounded-xl bg-[#F8F9FB] dark:bg-slate-800 border border-venus/40 dark:border-slate-700 mb-4">
              <button
                type="button"
                onClick={() => {
                  setInviteMode("invite_link");
                  setMemberModalError("");
                }}
                className={`py-2 rounded-lg text-xs font-extrabold transition-colors cursor-pointer ${
                  inviteMode === "invite_link"
                    ? "bg-planetary dark:bg-blue-600 text-white"
                    : "text-galaxy/65 dark:text-slate-300"
                }`}
              >
                {tr("Link Undangan", "Invite Link")}
              </button>
              <button
                type="button"
                onClick={() => {
                  setInviteMode("direct");
                  setMemberModalError("");
                }}
                className={`py-2 rounded-lg text-xs font-extrabold transition-colors cursor-pointer ${
                  inviteMode === "direct"
                    ? "bg-planetary dark:bg-blue-600 text-white"
                    : "text-galaxy/65 dark:text-slate-300"
                }`}
              >
                {tr("Tambah Langsung", "Add Registered")}
              </button>
            </div>

            {memberModalError && (
              <div className="mb-3 flex items-center gap-2 text-xs font-bold text-red-600 dark:text-red-400 bg-red-50 dark:bg-red-950/40 px-3 py-2 rounded-xl">
                <AlertCircle className="w-4 h-4 shrink-0" />
                <span>{memberModalError}</span>
              </div>
            )}

            {createdInviteInfo && (
              <div className="mb-4 p-3 rounded-2xl bg-emerald-50 dark:bg-emerald-950/40 border border-emerald-200 dark:border-emerald-800 space-y-2">
                <p className="text-xs font-extrabold text-emerald-800 dark:text-emerald-300">
                  {tr(
                    `Undangan dibuat untuk ${createdInviteInfo.email}!`,
                    `Invite created for ${createdInviteInfo.email}!`
                  )}
                </p>
                <div className="flex items-center gap-2">
                  <code className="flex-1 text-[11px] font-bold bg-white dark:bg-slate-900 px-2.5 py-1.5 rounded-lg border border-emerald-200 dark:border-emerald-800 text-emerald-700 dark:text-emerald-300 truncate">
                    {createdInviteInfo.inviteUrl}
                  </code>
                  <button
                    type="button"
                    onClick={() =>
                      void copyToClipboard(createdInviteInfo.inviteUrl, "new-invite")
                    }
                    className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white text-[11px] font-bold cursor-pointer"
                  >
                    {copiedKey === "new-invite" ? (
                      <Check className="w-3.5 h-3.5" />
                    ) : (
                      <Copy className="w-3.5 h-3.5" />
                    )}
                    {copiedKey === "new-invite"
                      ? tr("Disalin", "Copied")
                      : tr("Salin", "Copy")}
                  </button>
                </div>
                <p className="text-[10px] text-emerald-700/80 dark:text-emerald-300/80">
                  API: <code>{createdInviteInfo.apiUrl}</code>
                </p>
              </div>
            )}

            <form onSubmit={handleAddMemberOrInvite} className="space-y-4">
              <div>
                <input
                  type="email"
                  autoFocus
                  required
                  value={memberEmail}
                  onChange={(e) => setMemberEmail(e.target.value)}
                  placeholder={tr("email.teman@contoh.com", "teammate@example.com")}
                  className="w-full bg-white dark:bg-slate-800 border border-venus/50 dark:border-slate-700 rounded-xl px-4 py-3 text-sm text-galaxy dark:text-slate-100 focus:ring-2 focus:ring-planetary/50 focus:outline-none text-center font-medium"
                />
              </div>
              <div>
                <label className="block text-xs font-bold text-galaxy/75 dark:text-slate-300 mb-1.5 text-center">
                  {tr("Hak akses", "Access role")}
                </label>
                <select
                  value={memberRole}
                  onChange={(e) => setMemberRole(e.target.value)}
                  className="w-full bg-white dark:bg-slate-800 border border-venus/50 dark:border-slate-700 rounded-xl px-4 py-3 text-sm text-galaxy dark:text-slate-100 focus:ring-2 focus:ring-planetary/50 focus:outline-none text-center font-bold"
                >
                  <option value="EDITOR">
                    {tr(
                      "Editor — boleh ubah tugas, catatan, file",
                      "Editor — can edit tasks, notes, files"
                    )}
                  </option>
                  <option value="VIEWER">
                    {tr("Viewer — hanya lihat & unduh", "Viewer — view & download only")}
                  </option>
                </select>
              </div>
              <div className="pt-1">
                <button
                  type="submit"
                  disabled={isPending}
                  className="w-full bg-[#1e3a8a] dark:bg-blue-600 text-white py-3.5 rounded-xl font-bold text-sm hover:bg-galaxy dark:hover:bg-blue-500 transition-colors shadow-md flex items-center justify-center cursor-pointer"
                >
                  {isPending ? (
                    <Loader2 className="w-5 h-5 mr-2 animate-spin" />
                  ) : null}
                  {inviteMode === "invite_link"
                    ? tr("Buat Link Undangan", "Generate Invite Link")
                    : tr("Tambahkan Anggota", "Add Member")}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* 4. MODAL PREVIEW FILE LOKAL */}
      {previewFile &&
        (() => {
          const daftar = project.attachments || [];
          const i = daftar.findIndex((f) => f.id === previewFile.id);
          return (
            <FilePreviewModal
              file={previewFile}
              tr={tr}
              posisi={i >= 0 ? `${i + 1} / ${daftar.length}` : undefined}
              onClose={() => setPreviewFile(null)}
              onPrev={i > 0 ? () => setPreviewFile(daftar[i - 1]) : undefined}
              onNext={
                i >= 0 && i < daftar.length - 1
                  ? () => setPreviewFile(daftar[i + 1])
                  : undefined
              }
            />
          );
        })()}

      {/* 5. MODAL PREVIEW GOOGLE WORKSPACE */}
      {previewWorkspace && (
        <WorkspacePreviewModal
          item={previewWorkspace}
          tr={tr}
          onClose={() => setPreviewWorkspace(null)}
        />
      )}

      {/* 6. MODAL TAUTKAN FILE GOOGLE DRIVE / WORKSPACE (Error rendered INSIDE modal) */}
      {isLinkModalOpen && (
        <div
          className="fixed inset-0 bg-galaxy/50 dark:bg-black/75 backdrop-blur-sm flex items-center justify-center z-[105] p-4"
          onClick={() => setIsLinkModalOpen(false)}
          role="dialog"
          aria-modal="true"
          aria-label={tr("Tautkan Google Workspace", "Link Google Workspace File")}
        >
          <div
            className="bg-white dark:bg-slate-900 border border-venus/40 dark:border-slate-700 w-full max-w-md rounded-3xl shadow-2xl overflow-hidden relative pt-9 pb-6 px-7"
            onClick={(e) => e.stopPropagation()}
          >
            <button
              type="button"
              onClick={() => setIsLinkModalOpen(false)}
              aria-label={tr("Tutup modal tautan", "Close link modal")}
              className="absolute top-5 right-5 text-galaxy/40 dark:text-slate-400 hover:text-red-500 cursor-pointer"
            >
              <X className="w-5 h-5" />
            </button>
            <h3 className="font-extrabold text-galaxy dark:text-slate-100 text-lg text-center mb-1">
              {tr("Tautkan Google Workspace", "Link Google Workspace File")}
            </h3>
            <p className="text-center text-xs text-galaxy/55 dark:text-slate-400 mb-4">
              {tr(
                "Tempel URL Google Drive, Docs, Sheets, Slides, atau File ID.",
                "Paste a Google Drive, Docs, Sheets, Slides URL or File ID."
              )}
            </p>

            {linkModalError && (
              <div className="mb-3 flex items-center gap-2 text-xs font-bold text-red-600 dark:text-red-400 bg-red-50 dark:bg-red-950/40 px-3 py-2 rounded-xl">
                <AlertCircle className="w-4 h-4 shrink-0" />
                <span>{linkModalError}</span>
              </div>
            )}

            <form onSubmit={handleLinkSubmit} className="space-y-4">
              <div>
                <label className="block text-xs font-bold text-galaxy/75 dark:text-slate-300 mb-1">
                  {tr("URL / File ID Google", "Google URL / File ID")}
                </label>
                <input
                  type="text"
                  required
                  autoFocus
                  value={linkForm.url}
                  onChange={(e) =>
                    setLinkForm({ ...linkForm, url: e.target.value })
                  }
                  placeholder="https://docs.google.com/document/d/..."
                  className="w-full bg-white dark:bg-slate-800 border border-venus/50 dark:border-slate-700 text-galaxy dark:text-slate-100 rounded-xl px-3.5 py-2.5 text-sm outline-none focus:ring-2 focus:ring-planetary/40"
                />
              </div>
              <div>
                <label className="block text-xs font-bold text-galaxy/75 dark:text-slate-300 mb-1">
                  {tr("Judul Tampilan (Opsional)", "Display Name (Optional)")}
                </label>
                <input
                  type="text"
                  value={linkForm.name}
                  onChange={(e) =>
                    setLinkForm({ ...linkForm, name: e.target.value })
                  }
                  placeholder={tr(
                    "Contoh: Laporan Sprint Tim",
                    "e.g. Team Sprint Report"
                  )}
                  className="w-full bg-white dark:bg-slate-800 border border-venus/50 dark:border-slate-700 text-galaxy dark:text-slate-100 rounded-xl px-3.5 py-2.5 text-sm outline-none focus:ring-2 focus:ring-planetary/40"
                />
              </div>
              <button
                type="submit"
                disabled={workspaceBusy === "linking"}
                className="w-full bg-[#2e42a5] dark:bg-blue-600 text-white py-3 rounded-xl font-bold text-sm hover:bg-blue-800 dark:hover:bg-blue-500 transition-colors flex items-center justify-center gap-2 cursor-pointer"
              >
                {workspaceBusy === "linking" && (
                  <Loader2 className="w-4 h-4 animate-spin" />
                )}
                {tr("Simpan ke Project", "Save to Project")}
              </button>
            </form>
          </div>
        </div>
      )}

      {/* 7. MODAL BUAT FILE BARU DI GOOGLE WORKSPACE (Error rendered INSIDE modal) */}
      {isCreateDocOpen && (
        <div
          className="fixed inset-0 bg-galaxy/50 dark:bg-black/75 backdrop-blur-sm flex items-center justify-center z-[105] p-4"
          onClick={() => setIsCreateDocOpen(false)}
          role="dialog"
          aria-modal="true"
          aria-label={tr("Buat File di Google Workspace", "Create in Google Workspace")}
        >
          <div
            className="bg-white dark:bg-slate-900 border border-venus/40 dark:border-slate-700 w-full max-w-md rounded-3xl shadow-2xl overflow-hidden relative pt-9 pb-6 px-7"
            onClick={(e) => e.stopPropagation()}
          >
            <button
              type="button"
              onClick={() => setIsCreateDocOpen(false)}
              aria-label={tr("Tutup modal buat file", "Close create document modal")}
              className="absolute top-5 right-5 text-galaxy/40 dark:text-slate-400 hover:text-red-500 cursor-pointer"
            >
              <X className="w-5 h-5" />
            </button>
            <h3 className="font-extrabold text-galaxy dark:text-slate-100 text-lg text-center mb-1">
              {tr("Buat File di Google Workspace", "Create in Google Workspace")}
            </h3>
            <p className="text-center text-xs text-galaxy/55 dark:text-slate-400 mb-4">
              {tr(
                "File dibuat langsung di Google Drive Anda dan tertaut otomatis ke project ini.",
                "Created directly on your Google Drive and auto-linked to this project."
              )}
            </p>

            {createDocError && (
              <div className="mb-3 flex items-center gap-2 text-xs font-bold text-red-600 dark:text-red-400 bg-red-50 dark:bg-red-950/40 px-3 py-2 rounded-xl">
                <AlertCircle className="w-4 h-4 shrink-0" />
                <span>{createDocError}</span>
              </div>
            )}

            <form onSubmit={handleCreateGoogleDoc} className="space-y-4">
              <div className="grid grid-cols-3 gap-2">
                {(["DOCS", "SHEETS", "SLIDES"] as const).map((kind) => (
                  <button
                    key={kind}
                    type="button"
                    onClick={() =>
                      setNewDocForm({ ...newDocForm, docType: kind })
                    }
                    className={`py-2.5 rounded-xl border text-xs font-extrabold transition-colors cursor-pointer ${
                      newDocForm.docType === kind
                        ? "border-[#2e42a5] dark:border-blue-500 bg-blue-50 text-[#2e42a5] dark:bg-blue-950/60 dark:text-blue-300"
                        : "border-venus/50 dark:border-slate-700 text-galaxy/70 dark:text-slate-300 hover:border-planetary dark:hover:border-blue-400"
                    }`}
                  >
                    {kind === "DOCS"
                      ? "Google Docs"
                      : kind === "SHEETS"
                        ? "Google Sheets"
                        : "Google Slides"}
                  </button>
                ))}
              </div>
              <div>
                <label className="block text-xs font-bold text-galaxy/75 dark:text-slate-300 mb-1">
                  {tr("Nama Dokumen", "Document Title")}
                </label>
                <input
                  type="text"
                  required
                  autoFocus
                  value={newDocForm.title}
                  onChange={(e) =>
                    setNewDocForm({ ...newDocForm, title: e.target.value })
                  }
                  placeholder={tr(
                    "Contoh: Notulen & Rencana Riset",
                    "e.g. Research Outline"
                  )}
                  className="w-full bg-white dark:bg-slate-800 border border-venus/50 dark:border-slate-700 text-galaxy dark:text-slate-100 rounded-xl px-3.5 py-2.5 text-sm outline-none focus:ring-2 focus:ring-planetary/40"
                />
              </div>
              <button
                type="submit"
                disabled={workspaceBusy === "creating"}
                className="w-full bg-[#2e42a5] dark:bg-blue-600 text-white py-3 rounded-xl font-bold text-sm hover:bg-blue-800 dark:hover:bg-blue-500 transition-colors flex items-center justify-center gap-2 cursor-pointer"
              >
                {workspaceBusy === "creating" && (
                  <Loader2 className="w-4 h-4 animate-spin" />
                )}
                {tr("Buat & Buka Preview", "Create & Preview")}
              </button>
            </form>
          </div>
        </div>
      )}

      {/* 8. MODAL KONFIRMASI UP TO DRIVE DENGAN OPSI keepLocal */}
      {promoteConfirmFile && (
        <div
          className="fixed inset-0 bg-galaxy/50 dark:bg-black/75 backdrop-blur-sm flex items-center justify-center z-[115] p-4"
          onClick={() => setPromoteConfirmFile(null)}
          role="dialog"
          aria-modal="true"
          aria-label={tr("Konfirmasi Unggah ke Drive", "Confirm Upload to Drive")}
        >
          <div
            className="bg-white dark:bg-slate-900 border border-venus/40 dark:border-slate-700 w-full max-w-md rounded-3xl shadow-2xl p-6 relative space-y-4"
            onClick={(e) => e.stopPropagation()}
          >
            <button
              type="button"
              onClick={() => setPromoteConfirmFile(null)}
              aria-label={tr("Tutup dialog", "Close dialog")}
              className="absolute top-4 right-4 text-galaxy/40 dark:text-slate-400 hover:text-red-500 cursor-pointer"
            >
              <X className="w-5 h-5" />
            </button>
            <h3 className="text-base font-extrabold text-galaxy dark:text-slate-100 flex items-center gap-2">
              <UploadCloud className="w-5 h-5 text-emerald-600 dark:text-emerald-400" />
              {tr("Unggah File Lokal ke Google Drive", "Upload Local File to Google Drive")}
            </h3>
            <p className="text-xs text-galaxy/65 dark:text-slate-300 leading-relaxed">
              {tr(
                `File "${promoteConfirmFile.name}" akan diunggah ke Google Drive dan ditautkan ke project ini.`,
                `"${promoteConfirmFile.name}" will be uploaded to Google Drive and linked to this project.`
              )}
            </p>
            <label className="flex items-start gap-2.5 p-3 rounded-xl bg-[#F8F9FB] dark:bg-slate-800/70 border border-venus/40 dark:border-slate-700 cursor-pointer">
              <input
                type="checkbox"
                checked={promoteKeepLocal}
                onChange={(e) => setPromoteKeepLocal(e.target.checked)}
                className="mt-0.5 rounded"
              />
              <span className="text-xs text-galaxy/80 dark:text-slate-200 font-semibold">
                {tr(
                  "Simpan juga salinan lokal (offline). Hapus centang untuk menghapus file lokal setelah berhasil naik ke Drive.",
                  "Keep local offline copy. Uncheck to remove the local server copy after uploading to Drive."
                )}
              </span>
            </label>
            <div className="flex items-center justify-end gap-2 pt-1">
              <button
                type="button"
                onClick={() => setPromoteConfirmFile(null)}
                className="px-4 py-2 rounded-xl border border-venus/50 dark:border-slate-700 text-xs font-bold text-galaxy/70 dark:text-slate-300 hover:bg-venus/20 dark:hover:bg-slate-800 cursor-pointer"
              >
                {tr("Batal", "Cancel")}
              </button>
              <button
                type="button"
                disabled={workspaceBusy === `promoting:${promoteConfirmFile.id}`}
                onClick={() => void handleConfirmPromoteToDrive()}
                className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-extrabold transition-colors disabled:opacity-50 cursor-pointer"
              >
                {workspaceBusy === `promoting:${promoteConfirmFile.id}` && (
                  <Loader2 className="w-3.5 h-3.5 animate-spin" />
                )}
                {tr("Unggah ke Drive", "Upload to Drive")}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
