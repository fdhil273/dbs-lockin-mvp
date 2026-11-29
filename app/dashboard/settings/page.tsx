"use client";

import { useState, useEffect, useRef, useCallback, useSyncExternalStore } from "react";
import { useRouter } from "next/navigation";
import {
  UserCircle2,
  CalendarDays,
  Lock,
  Camera,
  Edit,
  LogOut,
  Save,
  X,
  Loader2,
  CheckCircle2,
  Palette,
  Monitor,
  Sun,
  Moon,
  Languages,
  Trash2,
  Eye,
  EyeOff,
  Mic,
  Cpu,
  Cloud,
  KeyRound,
  Webhook,
  Copy,
  Check,
  Plus,
  BarChart3,
  ShieldCheck,
  AlertCircle,
  RefreshCw,
} from "lucide-react";
import {
  getUserProfile,
  updateUserProfile,
  updateSttSettings,
  saveAvatar,
  type SttProvider,
} from "@/app/actions/settings";
import { logoutUser } from "@/app/actions/auth";
import Toast from "@/components/Toast";
import AiEngineSettings from "@/components/AiEngineSettings";
import GoogleWorkspaceSettings from "@/components/GoogleWorkspaceSettings";
import PillSetting from "@/components/PillSetting";
import { useAppPrefs, type ThemePref } from "@/components/AppPreferencesProvider";

interface SavedProfileSnapshot {
  name: string;
  email: string;
  birthDate: string;
}

interface ApiTokenItem {
  id: string;
  name: string;
  scopes: string;
  lastUsedAt: string | null;
  createdAt: string;
}

interface WebhookEndpointItem {
  id: string;
  url: string;
  events: string[];
  enabled: boolean;
  createdAt: string;
}

interface UsageCategoryTotals {
  category: string;
  totalUnits: number;
  cloudUnits: number;
  localExemptUnits: number;
  count: number;
}

interface UsageSummaryPayload {
  days: number;
  cloudUnits: number;
  localExemptUnits: number;
  totalUnits: number;
  byCategory: Record<string, UsageCategoryTotals>;
}

const WEBHOOK_EVENT_OPTIONS = [
  { id: "meeting.completed", labelId: "Rapat selesai", labelEn: "Meeting completed" },
  { id: "task.created", labelId: "Tugas dibuat", labelEn: "Task created" },
  { id: "task.completed", labelId: "Tugas selesai", labelEn: "Task completed" },
  { id: "*", labelId: "Semua event (*)", labelEn: "All events (*)" },
] as const;

const subscribeNoop = () => () => {};
const getClientOrigin = () => (typeof window !== "undefined" ? window.location.origin : "");
const getServerOrigin = () => "";

export default function SettingsPage() {
  const router = useRouter();
  const { lang, setLang, theme, systemTheme, setTheme, t } = useAppPrefs();
  const tr = useCallback((idText: string, enText: string) => (lang === "en" ? enText : idText), [lang]);
  const mcpOrigin = useSyncExternalStore(subscribeNoop, getClientOrigin, getServerOrigin);

  const [savedProfile, setSavedProfile] = useState<SavedProfileSnapshot>({
    name: "",
    email: "",
    birthDate: "",
  });
  const [formData, setFormData] = useState({
    name: "",
    email: "",
    birthDate: "",
    password: "••••••••",
    currentPassword: "",
  });
  const [showPassword, setShowPassword] = useState(false);
  const [showCurrentPassword, setShowCurrentPassword] = useState(false);

  const [isEditing, setIsEditing] = useState(false);
  const [isSaving, setIsSaving] = useState(false);
  const [showSuccess, setShowSuccess] = useState(false);
  const [isLoadingFetch, setIsLoadingFetch] = useState(true);
  const [avatar, setAvatar] = useState<string | null>(null);
  const [toast, setToast] = useState<{ ok: boolean; msg: string } | null>(null);
  const [uploading, setUploading] = useState(false);
  const [clearingLocal, setClearingLocal] = useState(false);
  const fileRef = useRef<HTMLInputElement | null>(null);

  // STT Settings (M-10)
  const [sttProvider, setSttProvider] = useState<SttProvider>("deepgram");
  const [sttBaseUrl, setSttBaseUrl] = useState("http://127.0.0.1:8081");
  const [sttModel, setSttModel] = useState("whisper-1");
  const [savingStt, setSavingStt] = useState(false);
  const [sttMsg, setSttMsg] = useState<{ ok: boolean; text: string } | null>(null);

  // MCP API Tokens, Webhooks & Usage Ledger (M-12 + §4.3)
  const [ecoLoading, setEcoLoading] = useState(true);
  const [ecoError, setEcoError] = useState<string | null>(null);
  const [tokens, setTokens] = useState<ApiTokenItem[]>([]);
  const [webhooks, setWebhooks] = useState<WebhookEndpointItem[]>([]);
  const [usage, setUsage] = useState<UsageSummaryPayload | null>(null);

  const [newTokenName, setNewTokenName] = useState("");
  const [newTokenScope, setNewTokenScope] = useState<"read,write" | "read">("read,write");
  const [creatingToken, setCreatingToken] = useState(false);
  const [createdPlainToken, setCreatedPlainToken] = useState<string | null>(null);
  const [revokingTokenId, setRevokingTokenId] = useState<string | null>(null);

  const [newWebhookUrl, setNewWebhookUrl] = useState("");
  const [newWebhookEvents, setNewWebhookEvents] = useState<string[]>(["meeting.completed"]);
  const [creatingWebhook, setCreatingWebhook] = useState(false);
  const [createdSigningSecret, setCreatedSigningSecret] = useState<string | null>(null);
  const [busyWebhookId, setBusyWebhookId] = useState<string | null>(null);
  const [copiedKey, setCopiedKey] = useState<string | null>(null);

  const copyToClipboard = async (key: string, text: string) => {
    try {
      await navigator.clipboard.writeText(text);
      setCopiedKey(key);
      setTimeout(() => setCopiedKey((prev) => (prev === key ? null : prev)), 2000);
    } catch {
      setToast({
        ok: false,
        msg: tr("Gagal menyalin ke clipboard.", "Failed to copy to clipboard."),
      });
    }
  };

  const loadEcosystemData = useCallback(
    async (showSpinner = false) => {
      if (showSpinner) setEcoLoading(true);
      try {
        const res = await fetch("/api/webhooks?days=30", { cache: "no-store" });
        if (!res.ok) {
          setEcoError(
            tr(
              `Gagal memuat data MCP, Webhook & Usage (HTTP ${res.status}).`,
              `Failed to load MCP, Webhooks & Usage data (HTTP ${res.status}).`,
            ),
          );
          return;
        }
        const data = (await res.json()) as {
          tokens?: ApiTokenItem[];
          webhooks?: WebhookEndpointItem[];
          usage?: UsageSummaryPayload;
        };
        setTokens(Array.isArray(data.tokens) ? data.tokens : []);
        setWebhooks(Array.isArray(data.webhooks) ? data.webhooks : []);
        setUsage(data.usage ?? null);
        setEcoError(null);
      } catch {
        setEcoError(
          tr(
            "Kesalahan jaringan saat memuat MCP, Webhook & Usage Ledger.",
            "Network error while loading MCP, Webhooks & Usage Ledger.",
          ),
        );
      } finally {
        setEcoLoading(false);
      }
    },
    [tr],
  );

  useEffect(() => {
    let active = true;

    const fetchProfile = async () => {
      const user = await getUserProfile();
      if (!active) return;
      if (user) {
        const snapshot: SavedProfileSnapshot = {
          name: user.name || t("sidebar.userFallback"),
          email: user.email || "",
          birthDate: user.birthDate || "",
        };
        setSavedProfile(snapshot);
        setFormData({
          ...snapshot,
          password: "••••••••",
          currentPassword: "",
        });
        if (user.avatar) setAvatar(user.avatar);
        if (
          user.sttProvider === "deepgram" ||
          user.sttProvider === "gemini" ||
          user.sttProvider === "lokal"
        ) {
          setSttProvider(user.sttProvider);
        }
        setSttBaseUrl(user.sttBaseUrl || "http://127.0.0.1:8081");
        setSttModel(user.sttModel || "whisper-1");
      }
      setIsLoadingFetch(false);
    };

    const fetchEco = async () => {
      try {
        const res = await fetch("/api/webhooks?days=30", { cache: "no-store" });
        if (!active) return;
        if (!res.ok) {
          setEcoError(
            tr(
              `Gagal memuat data MCP, Webhook & Usage (HTTP ${res.status}).`,
              `Failed to load MCP, Webhooks & Usage data (HTTP ${res.status}).`,
            ),
          );
          return;
        }
        const data = (await res.json()) as {
          tokens?: ApiTokenItem[];
          webhooks?: WebhookEndpointItem[];
          usage?: UsageSummaryPayload;
        };
        if (!active) return;
        setTokens(Array.isArray(data.tokens) ? data.tokens : []);
        setWebhooks(Array.isArray(data.webhooks) ? data.webhooks : []);
        setUsage(data.usage ?? null);
        setEcoError(null);
      } catch {
        if (active) {
          setEcoError(
            tr(
              "Kesalahan jaringan saat memuat MCP, Webhook & Usage Ledger.",
              "Network error while loading MCP, Webhooks & Usage Ledger.",
            ),
          );
        }
      } finally {
        if (active) setEcoLoading(false);
      }
    };

    void fetchProfile();
    void fetchEco();
    return () => {
      active = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const handleSave = async () => {
    setIsSaving(true);

    const result = await updateUserProfile({
      name: formData.name,
      birthDate: formData.birthDate,
      password: formData.password,
      currentPassword: formData.currentPassword,
    });

    setIsSaving(false);

    if (result.success) {
      const updatedSnapshot: SavedProfileSnapshot = {
        name: formData.name.trim(),
        email: formData.email,
        birthDate: formData.birthDate.trim(),
      };
      setSavedProfile(updatedSnapshot);
      setFormData({
        ...updatedSnapshot,
        password: "••••••••",
        currentPassword: "",
      });
      setShowPassword(false);
      setShowCurrentPassword(false);
      setToast({ ok: true, msg: t("settings.savedToast") });
      setIsEditing(false);
      setShowSuccess(true);
      setTimeout(() => setShowSuccess(false), 3000);
    } else {
      setToast({ ok: false, msg: result.error || t("settings.saveFailToast") });
    }
  };

  const handleSaveStt = async () => {
    setSavingStt(true);
    setSttMsg(null);
    const res = await updateSttSettings({
      sttProvider,
      sttBaseUrl: sttProvider === "lokal" ? sttBaseUrl : null,
      sttModel,
    });
    setSavingStt(false);
    if (res.success) {
      if (res.sttBaseUrl) setSttBaseUrl(res.sttBaseUrl);
      if (res.sttModel) setSttModel(res.sttModel);
      const okText = tr("Pengaturan Speech-to-Text tersimpan.", "Speech-to-Text settings saved.");
      setSttMsg({ ok: true, text: okText });
      setToast({ ok: true, msg: okText });
    } else {
      const errText =
        res.error || tr("Gagal menyimpan pengaturan STT.", "Failed to save STT settings.");
      setSttMsg({ ok: false, text: errText });
      setToast({ ok: false, msg: errText });
    }
  };

  const handleCreateToken = async (e: React.FormEvent) => {
    e.preventDefault();
    const cleanName = newTokenName.trim();
    if (!cleanName) {
      setToast({
        ok: false,
        msg: tr("Masukkan nama API token terlebih dahulu.", "Enter an API token name first."),
      });
      return;
    }
    setCreatingToken(true);
    try {
      const res = await fetch("/api/webhooks", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          action: "create_token",
          name: cleanName,
          scopes: newTokenScope,
        }),
      });
      const data = (await res.json()) as {
        token?: ApiTokenItem;
        plainToken?: string;
        error?: string;
      };
      if (!res.ok || !data.token) {
        setToast({
          ok: false,
          msg: data.error || tr("Gagal membuat API token.", "Failed to create API token."),
        });
        return;
      }
      setTokens((prev) => [data.token!, ...prev]);
      setCreatedPlainToken(data.plainToken || null);
      setNewTokenName("");
      setToast({
        ok: true,
        msg: tr("API token berhasil dibuat. Salin sekarang!", "API token created. Copy it now!"),
      });
    } catch {
      setToast({
        ok: false,
        msg: tr("Kesalahan jaringan saat membuat token.", "Network error while creating token."),
      });
    } finally {
      setCreatingToken(false);
    }
  };

  const handleRevokeToken = async (id: string) => {
    setRevokingTokenId(id);
    try {
      const res = await fetch("/api/webhooks", {
        method: "DELETE",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ id, type: "token" }),
      });
      if (!res.ok) {
        const data = (await res.json().catch(() => ({}))) as { error?: string };
        setToast({
          ok: false,
          msg: data.error || tr("Gagal mencabut API token.", "Failed to revoke API token."),
        });
        return;
      }
      setTokens((prev) => prev.filter((item) => item.id !== id));
      setToast({ ok: true, msg: tr("API token dicabut.", "API token revoked.") });
    } catch {
      setToast({
        ok: false,
        msg: tr("Kesalahan jaringan saat mencabut token.", "Network error while revoking token."),
      });
    } finally {
      setRevokingTokenId(null);
    }
  };

  const toggleWebhookEventChoice = (evId: string) => {
    setNewWebhookEvents((prev) =>
      prev.includes(evId) ? prev.filter((x) => x !== evId) : [...prev, evId],
    );
  };

  const handleCreateWebhook = async (e: React.FormEvent) => {
    e.preventDefault();
    const cleanUrl = newWebhookUrl.trim();
    if (!cleanUrl) {
      setToast({
        ok: false,
        msg: tr("Masukkan URL webhook HTTPS.", "Enter an HTTPS webhook URL."),
      });
      return;
    }
    if (newWebhookEvents.length === 0) {
      setToast({
        ok: false,
        msg: tr("Pilih minimal satu event webhook.", "Select at least one webhook event."),
      });
      return;
    }
    setCreatingWebhook(true);
    try {
      const res = await fetch("/api/webhooks", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          action: "create_webhook",
          url: cleanUrl,
          events: newWebhookEvents,
        }),
      });
      const data = (await res.json()) as {
        webhook?: WebhookEndpointItem;
        signingSecret?: string;
        error?: string;
      };
      if (!res.ok || !data.webhook) {
        setToast({
          ok: false,
          msg: data.error || tr("Gagal menambah webhook.", "Failed to add webhook."),
        });
        return;
      }
      setWebhooks((prev) => [data.webhook!, ...prev]);
      setCreatedSigningSecret(data.signingSecret || null);
      setNewWebhookUrl("");
      setToast({ ok: true, msg: tr("Webhook ditambahkan.", "Webhook added.") });
    } catch {
      setToast({
        ok: false,
        msg: tr("Kesalahan jaringan saat menambah webhook.", "Network error while adding webhook."),
      });
    } finally {
      setCreatingWebhook(false);
    }
  };

  const handleToggleWebhook = async (wh: WebhookEndpointItem) => {
    setBusyWebhookId(wh.id);
    try {
      const res = await fetch("/api/webhooks", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ id: wh.id, enabled: !wh.enabled }),
      });
      const data = (await res.json().catch(() => ({}))) as {
        webhook?: WebhookEndpointItem;
        error?: string;
      };
      if (!res.ok || !data.webhook) {
        setToast({
          ok: false,
          msg: data.error || tr("Gagal mengubah status webhook.", "Failed to toggle webhook."),
        });
        return;
      }
      setWebhooks((prev) => prev.map((item) => (item.id === wh.id ? data.webhook! : item)));
    } catch {
      setToast({
        ok: false,
        msg: tr("Kesalahan jaringan saat memperbarui webhook.", "Network error updating webhook."),
      });
    } finally {
      setBusyWebhookId(null);
    }
  };

  const handleDeleteWebhook = async (id: string) => {
    setBusyWebhookId(id);
    try {
      const res = await fetch("/api/webhooks", {
        method: "DELETE",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ id, type: "webhook" }),
      });
      if (!res.ok) {
        const data = (await res.json().catch(() => ({}))) as { error?: string };
        setToast({
          ok: false,
          msg: data.error || tr("Gagal menghapus webhook.", "Failed to delete webhook."),
        });
        return;
      }
      setWebhooks((prev) => prev.filter((item) => item.id !== id));
      setToast({ ok: true, msg: tr("Webhook dihapus.", "Webhook deleted.") });
    } catch {
      setToast({
        ok: false,
        msg: tr("Kesalahan jaringan saat menghapus webhook.", "Network error deleting webhook."),
      });
    } finally {
      setBusyWebhookId(null);
    }
  };

  const pilihFoto = async (file?: File | null) => {
    if (!file) return;
    if (!file.type.startsWith("image/")) {
      setToast({ ok: false, msg: t("settings.avatarFail") });
      return;
    }
    setUploading(true);
    try {
      const bmp = await createImageBitmap(file);
      try {
        const size = 256;
        const canvas = document.createElement("canvas");
        canvas.width = size;
        canvas.height = size;
        const ctx = canvas.getContext("2d");
        if (!ctx) throw new Error("Canvas context unavailable");
        const side = Math.min(bmp.width, bmp.height);
        ctx.drawImage(bmp, (bmp.width - side) / 2, (bmp.height - side) / 2, side, side, 0, 0, size, size);
        const dataUrl = canvas.toDataURL("image/jpeg", 0.85);
        const r = await saveAvatar(dataUrl);
        if (r.success) {
          setAvatar(dataUrl);
          setToast({ ok: true, msg: t("settings.avatarUpdated") });
        } else {
          setToast({ ok: false, msg: t("settings.avatarFail") });
        }
      } finally {
        bmp.close?.();
      }
    } catch {
      setToast({ ok: false, msg: t("settings.avatarFail") });
    } finally {
      setUploading(false);
    }
  };

  const handleClearLocalData = async () => {
    setClearingLocal(true);
    try {
      const res = await window.lockinApp?.clearLocalData?.();
      if (res && res.ok === false) {
        setToast({ ok: false, msg: t("settings.clearLocalFail") });
        return;
      }
      try {
        const savedTheme = localStorage.getItem("color-scheme");
        const savedLang = localStorage.getItem("lockin-lang");
        sessionStorage.clear();
        localStorage.clear();
        if (savedTheme === "light" || savedTheme === "dark") localStorage.setItem("color-scheme", savedTheme);
        if (savedLang === "id" || savedLang === "en") localStorage.setItem("lockin-lang", savedLang);
      } catch {}
      setToast({ ok: true, msg: t("settings.clearLocalSuccess") });
    } catch {
      setToast({ ok: false, msg: t("settings.clearLocalFail") });
    } finally {
      setClearingLocal(false);
    }
  };

  const handleCancel = () => {
    setFormData({
      ...savedProfile,
      password: "••••••••",
      currentPassword: "",
    });
    setShowPassword(false);
    setShowCurrentPassword(false);
    setIsEditing(false);
  };

  if (isLoadingFetch) {
    return (
      <div className="h-full flex items-center justify-center bg-[#f8fafc] dark:bg-[#0B101B]">
        <Loader2 className="w-8 h-8 animate-spin text-[#2e42a5] dark:text-blue-400" />
      </div>
    );
  }

  const themeOptions: { id: ThemePref; label: string; icon: typeof Monitor }[] = [
    {
      id: "system",
      label: systemTheme === "dark" ? t("settings.themeSystemDark") : t("settings.themeSystemLight"),
      icon: Monitor,
    },
    { id: "light", label: t("settings.themeLight"), icon: Sun },
    { id: "dark", label: t("settings.themeDark"), icon: Moon },
  ];

  const sttOptions: Array<{
    id: SttProvider;
    title: string;
    desc: string;
    badge: string;
    icon: typeof Cloud;
  }> = [
    {
      id: "deepgram",
      title: "Deepgram Nova",
      desc: tr(
        "Streaming cloud cepat dengan diarisasi pembicara (default).",
        "Fast cloud streaming with speaker diarization (default).",
      ),
      badge: "Cloud",
      icon: Cloud,
    },
    {
      id: "gemini",
      title: "Gemini Audio",
      desc: tr(
        "Transkripsi multimodal lewat Gemini API menggunakan kunci yang sudah ada.",
        "Multimodal transcription via Gemini API using your existing key.",
      ),
      badge: "Cloud",
      icon: Mic,
    },
    {
      id: "lokal",
      title: tr("Whisper Lokal (BYO)", "Local Whisper (BYO)"),
      desc: tr(
        "Audio diproses di server OpenAI-compatible lokal (whisper.cpp / faster-whisper). Privat & bebas kuota cloud.",
        "Audio stays on your local OpenAI-compatible server (whisper.cpp / faster-whisper). Private & cloud-exempt.",
      ),
      badge: tr("Lokal · Bebas Kuota", "Local · Exempt"),
      icon: Cpu,
    },
  ];

  const categoryLabels: Record<string, { label: string; unit: string }> = {
    STT_SECONDS: {
      label: tr("Transkripsi Audio (STT)", "Speech-to-Text (STT)"),
      unit: tr("detik", "sec"),
    },
    AI_CHAT: {
      label: tr("Chat & Triage AI", "AI Chat & Triage"),
      unit: tr("permintaan", "req"),
    },
    MEETING_SUMMARY: {
      label: tr("Ringkasan Notulen (MoM)", "Meeting Summary (MoM)"),
      unit: tr("rapat", "run"),
    },
    DOC_EXPORT: {
      label: tr("Ekspor Dokumen", "Document Export"),
      unit: tr("ekspor", "exp"),
    },
    LIVE_QA: {
      label: tr("Live Q&A Rapat", "Live Meeting Q&A"),
      unit: tr("tanya", "ask"),
    },
  };

  const mcpEndpointUrl = mcpOrigin ? `${mcpOrigin}/api/mcp` : "/api/mcp";
  const usageCategories = usage ? Object.values(usage.byCategory) : [];

  return (
    <div className="h-full flex flex-col p-6 md:p-10 overflow-y-auto custom-scrollbar bg-[#f8fafc] dark:bg-[#0B101B] relative">
      {showSuccess && (
        <div
          role="status"
          className="absolute top-10 right-10 bg-green-100 dark:bg-emerald-950/90 border border-green-200 dark:border-emerald-700 text-green-700 dark:text-emerald-300 px-4 py-3 rounded-xl flex items-center gap-2 shadow-lg animate-in fade-in slide-in-from-top-5 z-50"
        >
          <CheckCircle2 className="w-5 h-5" />
          <span className="text-sm font-bold">{t("settings.savedBanner")}</span>
        </div>
      )}

      <div className="max-w-4xl w-full mx-auto pb-20">
        <h1 className="text-2xl md:text-3xl font-extrabold text-[#1e2a5e] dark:text-slate-100 mb-6 tracking-tight">
          {t("settings.title")}
        </h1>

        <div className="bg-white dark:bg-[#111827] rounded-3xl shadow-sm border border-gray-100 dark:border-slate-800 p-6 sm:p-8 md:p-12">
          <div className="flex justify-center mb-12">
            <div className="relative">
              <div className="w-24 h-24 bg-[#e0e7ff] dark:bg-blue-950 text-[#2e42a5] dark:text-blue-300 rounded-full flex items-center justify-center text-4xl font-bold overflow-hidden">
                {avatar ? (
                  // eslint-disable-next-line @next/next/no-img-element
                  <img
                    src={avatar}
                    alt={lang === "en" ? "Profile photo" : "Foto profil"}
                    className="w-full h-full object-cover"
                  />
                ) : (
                  (formData.name || "U").charAt(0).toUpperCase()
                )}
              </div>
              <input
                ref={fileRef}
                type="file"
                accept="image/*"
                className="hidden"
                onChange={(e) => {
                  const chosen = e.target.files?.[0];
                  e.target.value = "";
                  void pilihFoto(chosen);
                }}
              />
              <button
                type="button"
                onClick={() => fileRef.current?.click()}
                title={t("settings.changePhoto")}
                aria-label={t("settings.changePhoto")}
                className="absolute bottom-0 right-0 p-1.5 rounded-full border-[3px] border-white dark:border-[#111827] transition-colors shadow-sm bg-blue-600 hover:bg-blue-700 cursor-pointer"
              >
                {uploading ? (
                  <Loader2 className="w-4 h-4 text-white animate-spin" />
                ) : (
                  <Camera className="w-4 h-4 text-white" />
                )}
              </button>
            </div>
          </div>

          <div className="space-y-10">
            {/* Appearance & Language */}
            <section>
              <div className="flex items-start gap-3 mb-5">
                <Palette className="w-6 h-6 text-[#2e42a5] dark:text-blue-400 shrink-0" />
                <div>
                  <h2 className="text-base font-bold text-[#2e42a5] dark:text-blue-400">
                    {t("settings.appearanceTitle")}
                  </h2>
                  <p className="text-[13px] text-gray-500 dark:text-slate-400 mt-0.5">
                    {t("settings.appearanceSub")}
                  </p>
                </div>
              </div>

              <div className="ml-0 md:ml-9 space-y-5">
                {/* 3-State Theme Selector */}
                <div>
                  <label className="block text-xs font-bold text-gray-500 dark:text-slate-400 mb-2">
                    {t("settings.themeLabel")}
                  </label>
                  <div
                    role="radiogroup"
                    aria-label={t("settings.themeLabel")}
                    className="grid grid-cols-1 sm:grid-cols-3 gap-2.5"
                  >
                    {themeOptions.map((opt) => {
                      const active = theme === opt.id;
                      const Icon = opt.icon;
                      return (
                        <button
                          key={opt.id}
                          type="button"
                          role="radio"
                          aria-checked={active}
                          onClick={() => setTheme(opt.id)}
                          className={`flex items-center gap-2.5 rounded-xl px-4 py-3 text-xs font-bold border transition-all text-left cursor-pointer ${
                            active
                              ? "border-[#2e42a5] dark:border-blue-500 bg-blue-50/70 dark:bg-blue-950/60 text-[#1e2a5e] dark:text-blue-200 shadow-xs"
                              : "border-gray-200 dark:border-slate-700 bg-[#f8fafc] dark:bg-slate-800/70 text-gray-700 dark:text-slate-300 hover:border-gray-300 dark:hover:border-slate-600"
                          }`}
                        >
                          <Icon className="w-4 h-4 shrink-0" />
                          <span>{opt.label}</span>
                        </button>
                      );
                    })}
                  </div>
                </div>

                {/* Language Selector */}
                <div>
                  <label className="flex items-center gap-1.5 text-xs font-bold text-gray-500 dark:text-slate-400 mb-2">
                    <Languages className="w-3.5 h-3.5" />
                    {t("settings.langLabel")}
                  </label>
                  <div
                    role="radiogroup"
                    aria-label={t("settings.langLabel")}
                    className="inline-flex rounded-xl border border-gray-200 dark:border-slate-700 bg-[#f8fafc] dark:bg-slate-800/70 p-1 gap-1"
                  >
                    <button
                      type="button"
                      role="radio"
                      aria-checked={lang === "id"}
                      onClick={() => setLang("id")}
                      className={`px-4 py-2 rounded-lg text-xs font-bold transition-colors cursor-pointer ${
                        lang === "id"
                          ? "bg-[#2e42a5] dark:bg-blue-600 text-white shadow-xs"
                          : "text-gray-600 dark:text-slate-300 hover:bg-gray-200/60 dark:hover:bg-slate-700"
                      }`}
                    >
                      {t("settings.langId")}
                    </button>
                    <button
                      type="button"
                      role="radio"
                      aria-checked={lang === "en"}
                      onClick={() => setLang("en")}
                      className={`px-4 py-2 rounded-lg text-xs font-bold transition-colors cursor-pointer ${
                        lang === "en"
                          ? "bg-[#2e42a5] dark:bg-blue-600 text-white shadow-xs"
                          : "text-gray-600 dark:text-slate-300 hover:bg-gray-200/60 dark:hover:bg-slate-700"
                      }`}
                    >
                      {t("settings.langEn")}
                    </button>
                  </div>
                </div>
              </div>
            </section>

            {/* Account Information */}
            <section>
              <div className="flex items-start gap-3 mb-5">
                <UserCircle2 className="w-6 h-6 text-[#2e42a5] dark:text-blue-400 shrink-0" />
                <div>
                  <h2 className="text-base font-bold text-[#2e42a5] dark:text-blue-400">
                    {t("settings.accountTitle")}
                  </h2>
                  <p className="text-[13px] text-gray-500 dark:text-slate-400 mt-0.5">
                    {t("settings.accountSub")}
                  </p>
                </div>
              </div>
              <div className="grid grid-cols-1 md:grid-cols-2 gap-6 ml-0 md:ml-9">
                <div>
                  <label className="block text-xs font-bold text-gray-500 dark:text-slate-400 mb-2">
                    {t("settings.username")}
                  </label>
                  <input
                    type="text"
                    maxLength={100}
                    value={formData.name}
                    onChange={(e) => setFormData({ ...formData, name: e.target.value })}
                    disabled={!isEditing}
                    className={`w-full bg-[#f8fafc] dark:bg-slate-800/80 border border-transparent dark:border-slate-700 rounded-xl px-4 py-3.5 text-sm outline-none transition-all ${
                      isEditing
                        ? "text-gray-900 dark:text-slate-100 ring-2 ring-blue-100 dark:ring-blue-500/40 focus:ring-[#2e42a5]"
                        : "text-gray-600 dark:text-slate-300"
                    }`}
                  />
                </div>
                <div>
                  <label className="block text-xs font-bold text-gray-500 dark:text-slate-400 mb-2">
                    {t("settings.email")}
                  </label>
                  <input
                    type="text"
                    value={formData.email}
                    disabled
                    className="w-full bg-[#f8fafc] dark:bg-slate-800/50 border border-transparent dark:border-slate-800 rounded-xl px-4 py-3.5 text-sm outline-none text-gray-500 dark:text-slate-400 cursor-not-allowed"
                  />
                </div>
              </div>
            </section>

            {/* Personal */}
            <section>
              <div className="flex items-start gap-3 mb-5">
                <CalendarDays className="w-6 h-6 text-[#2e42a5] dark:text-blue-400 shrink-0" />
                <div>
                  <h2 className="text-base font-bold text-[#2e42a5] dark:text-blue-400">
                    {t("settings.personalTitle")}
                  </h2>
                  <p className="text-[13px] text-gray-500 dark:text-slate-400 mt-0.5">
                    {t("settings.personalSub")}
                  </p>
                </div>
              </div>
              <div className="grid grid-cols-1 md:grid-cols-2 gap-6 ml-0 md:ml-9">
                <div>
                  <label className="block text-xs font-bold text-gray-500 dark:text-slate-400 mb-2">
                    {t("settings.birthDate")}
                  </label>
                  <input
                    type="date"
                    value={formData.birthDate}
                    onChange={(e) => setFormData({ ...formData, birthDate: e.target.value })}
                    disabled={!isEditing}
                    className={`w-full bg-[#f8fafc] dark:bg-slate-800/80 border border-transparent dark:border-slate-700 rounded-xl px-4 py-3.5 text-sm outline-none transition-all ${
                      isEditing
                        ? "text-gray-900 dark:text-slate-100 ring-2 ring-blue-100 dark:ring-blue-500/40 focus:ring-[#2e42a5]"
                        : "text-gray-600 dark:text-slate-300"
                    }`}
                  />
                </div>

                {isEditing && formData.password && formData.password !== "••••••••" && (
                  <div>
                    <label className="block text-xs font-bold text-gray-500 dark:text-slate-400 mb-2">
                      {t("settings.currentPassword")}
                    </label>
                    <div className="relative">
                      <input
                        type={showCurrentPassword ? "text" : "password"}
                        maxLength={128}
                        value={formData.currentPassword}
                        onChange={(e) => setFormData({ ...formData, currentPassword: e.target.value })}
                        placeholder={t("settings.currentPasswordPlaceholder")}
                        className="w-full bg-[#f8fafc] dark:bg-slate-800 border border-transparent dark:border-slate-700 rounded-xl pl-4 pr-11 py-3.5 text-sm text-gray-900 dark:text-slate-100 outline-none ring-2 ring-blue-100 dark:ring-blue-500/40 focus:ring-[#2e42a5]"
                      />
                      <button
                        type="button"
                        onClick={() => setShowCurrentPassword((v) => !v)}
                        aria-label={
                          showCurrentPassword
                            ? tr("Sembunyikan password lama", "Hide current password")
                            : tr("Tampilkan password lama", "Show current password")
                        }
                        className="absolute right-3 top-1/2 -translate-y-1/2 text-gray-400 hover:text-gray-600 dark:hover:text-slate-200 cursor-pointer"
                      >
                        {showCurrentPassword ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                      </button>
                    </div>
                  </div>
                )}
              </div>
            </section>

            {/* Security */}
            <section>
              <div className="flex items-start gap-3 mb-5">
                <Lock className="w-6 h-6 text-[#2e42a5] dark:text-blue-400 shrink-0" />
                <div>
                  <h2 className="text-base font-bold text-[#2e42a5] dark:text-blue-400">
                    {t("settings.securityTitle")}
                  </h2>
                  <p className="text-[13px] text-gray-500 dark:text-slate-400 mt-0.5">
                    {t("settings.securitySub")}
                  </p>
                </div>
              </div>
              <div className="grid grid-cols-1 md:grid-cols-2 gap-6 ml-0 md:ml-9">
                <div>
                  <label className="block text-xs font-bold text-gray-500 dark:text-slate-400 mb-2">
                    {t("settings.password")}
                  </label>
                  <div className="relative">
                    <input
                      type={showPassword ? "text" : "password"}
                      maxLength={128}
                      value={formData.password}
                      onChange={(e) => setFormData({ ...formData, password: e.target.value })}
                      disabled={!isEditing}
                      onFocus={() => {
                        if (formData.password === "••••••••") setFormData({ ...formData, password: "" });
                      }}
                      className={`w-full bg-[#f8fafc] dark:bg-slate-800/80 border border-transparent dark:border-slate-700 rounded-xl pl-4 pr-11 py-3.5 text-sm outline-none transition-all ${
                        isEditing
                          ? "text-gray-900 dark:text-slate-100 ring-2 ring-blue-100 dark:ring-blue-500/40 focus:ring-[#2e42a5]"
                          : "text-gray-600 dark:text-slate-300"
                      }`}
                    />
                    {isEditing && (
                      <button
                        type="button"
                        onClick={() => setShowPassword((v) => !v)}
                        aria-label={
                          showPassword
                            ? tr("Sembunyikan password", "Hide password")
                            : tr("Tampilkan password", "Show password")
                        }
                        className="absolute right-3 top-1/2 -translate-y-1/2 text-gray-400 hover:text-gray-600 dark:hover:text-slate-200 cursor-pointer"
                      >
                        {showPassword ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                      </button>
                    )}
                  </div>
                </div>
              </div>
            </section>
          </div>

          <PillSetting />

          <AiEngineSettings />

          {/* Speech-to-Text (M-10: Deepgram / Gemini / Local Whisper BYO) */}
          <section className="mt-10 pt-8 border-t border-gray-100 dark:border-slate-800">
            <div className="flex items-start gap-3 mb-5">
              <Mic className="w-6 h-6 text-[#2e42a5] dark:text-blue-400 shrink-0" />
              <div>
                <h2 className="text-base font-bold text-[#2e42a5] dark:text-blue-400">
                  {tr(
                    "Speech-to-Text (Deepgram / Gemini / Local Whisper)",
                    "Speech-to-Text (Deepgram / Gemini / Local Whisper)",
                  )}
                </h2>
                <p className="text-[13px] text-gray-500 dark:text-slate-400 mt-0.5">
                  {tr(
                    "Pilih mesin transkripsi untuk Meet Note Taker & rekaman rapat. Mode Whisper Lokal memproses audio 100% di perangkat Anda.",
                    "Choose the transcription engine for Meet Note Taker & recordings. Local Whisper keeps audio 100% on your machine.",
                  )}
                </p>
              </div>
            </div>

            <div className="ml-0 md:ml-9 space-y-4">
              <div
                role="radiogroup"
                aria-label={tr("Provider Speech-to-Text", "Speech-to-Text Provider")}
                className="grid grid-cols-1 sm:grid-cols-3 gap-3"
              >
                {sttOptions.map((opt) => {
                  const active = sttProvider === opt.id;
                  const Icon = opt.icon;
                  return (
                    <button
                      key={opt.id}
                      type="button"
                      role="radio"
                      aria-checked={active}
                      onClick={() => setSttProvider(opt.id)}
                      className={`text-left rounded-2xl border p-4 transition-colors cursor-pointer ${
                        active
                          ? "border-[#2e42a5] dark:border-blue-500 bg-blue-50/50 dark:bg-blue-950/50"
                          : "border-gray-200 dark:border-slate-700 bg-[#f8fafc] dark:bg-slate-800/50 hover:border-gray-300 dark:hover:border-slate-600"
                      }`}
                    >
                      <div className="flex items-center justify-between gap-2">
                        <span className="flex items-center gap-2 font-bold text-[#1e2a5e] dark:text-slate-100 text-sm">
                          <Icon className="w-4 h-4 shrink-0" />
                          {opt.title}
                        </span>
                      </div>
                      <span
                        className={`inline-block mt-1.5 text-[10px] font-bold px-2 py-0.5 rounded-full ${
                          opt.id === "lokal"
                            ? "bg-emerald-100 dark:bg-emerald-950/70 text-emerald-700 dark:text-emerald-300"
                            : "bg-slate-100 dark:bg-slate-700/80 text-slate-600 dark:text-slate-300"
                        }`}
                      >
                        {opt.badge}
                      </span>
                      <p className="text-[12px] text-gray-500 dark:text-slate-400 mt-2 leading-snug">
                        {opt.desc}
                      </p>
                    </button>
                  );
                })}
              </div>

              {sttProvider === "lokal" && (
                <div className="rounded-2xl border border-gray-200 dark:border-slate-700 bg-[#f8fafc] dark:bg-slate-800/50 p-4 grid grid-cols-1 md:grid-cols-2 gap-4">
                  <div>
                    <label className="block text-xs font-bold text-gray-600 dark:text-slate-300 mb-1.5">
                      {tr("URL Server Whisper Lokal", "Local Whisper Base URL")}
                    </label>
                    <input
                      type="url"
                      value={sttBaseUrl}
                      onChange={(e) => setSttBaseUrl(e.target.value)}
                      placeholder="http://127.0.0.1:8081"
                      className="w-full rounded-xl border border-gray-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-gray-900 dark:text-slate-100 px-3 py-2 text-sm outline-none focus:ring-2 focus:ring-[#2e42a5]/30"
                    />
                    <p className="text-[11px] text-gray-500 dark:text-slate-400 mt-1">
                      {tr(
                        "Endpoint OpenAI-compatible (/v1/audio/transcriptions). Loopback diizinkan.",
                        "OpenAI-compatible endpoint (/v1/audio/transcriptions). Loopback allowed.",
                      )}
                    </p>
                  </div>
                  <div>
                    <label className="block text-xs font-bold text-gray-600 dark:text-slate-300 mb-1.5">
                      {tr("Model Whisper", "Whisper Model")}
                    </label>
                    <input
                      type="text"
                      maxLength={120}
                      value={sttModel}
                      onChange={(e) => setSttModel(e.target.value)}
                      placeholder="whisper-1"
                      className="w-full rounded-xl border border-gray-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-gray-900 dark:text-slate-100 px-3 py-2 text-sm outline-none focus:ring-2 focus:ring-[#2e42a5]/30"
                    />
                    <p className="text-[11px] text-gray-500 dark:text-slate-400 mt-1">
                      {tr(
                        "Contoh: whisper-1, large-v3-turbo, Systran/faster-whisper-medium.",
                        "Examples: whisper-1, large-v3-turbo, Systran/faster-whisper-medium.",
                      )}
                    </p>
                  </div>
                </div>
              )}

              <div className="flex items-center gap-3 flex-wrap">
                <button
                  type="button"
                  onClick={() => void handleSaveStt()}
                  disabled={savingStt}
                  className="bg-[#2e42a5] dark:bg-blue-600 hover:bg-blue-800 dark:hover:bg-blue-500 text-white px-5 py-2 rounded-xl text-sm font-bold flex items-center gap-2 disabled:opacity-50 cursor-pointer"
                >
                  {savingStt ? <Loader2 className="w-4 h-4 animate-spin" /> : <Save className="w-4 h-4" />}
                  {tr("Simpan Pengaturan STT", "Save STT Settings")}
                </button>
                {sttMsg && (
                  <span
                    role={sttMsg.ok ? "status" : "alert"}
                    className={`text-xs font-bold flex items-center gap-1 ${
                      sttMsg.ok
                        ? "text-emerald-600 dark:text-emerald-400"
                        : "text-rose-600 dark:text-rose-400"
                    }`}
                  >
                    {sttMsg.ok ? (
                      <CheckCircle2 className="w-4 h-4 shrink-0" />
                    ) : (
                      <AlertCircle className="w-4 h-4 shrink-0" />
                    )}
                    {sttMsg.text}
                  </span>
                )}
              </div>
            </div>
          </section>

          <GoogleWorkspaceSettings />

          {/* MCP API Tokens, Webhooks & Usage Ledger (M-12 + §4.3) */}
          <section className="mt-10 pt-8 border-t border-gray-100 dark:border-slate-800">
            <div className="flex items-start justify-between gap-3 mb-5">
              <div className="flex items-start gap-3">
                <KeyRound className="w-6 h-6 text-[#2e42a5] dark:text-blue-400 shrink-0" />
                <div>
                  <h2 className="text-base font-bold text-[#2e42a5] dark:text-blue-400">
                    {tr(
                      "MCP API Tokens, Webhooks & Usage Ledger",
                      "MCP API Tokens, Webhooks & Usage Ledger",
                    )}
                  </h2>
                  <p className="text-[13px] text-gray-500 dark:text-slate-400 mt-0.5">
                    {tr(
                      "Hubungkan agen AI eksternal (Claude, Cursor, Windsurf) via Streamable HTTP MCP, terima notifikasi webhook, dan pantau pemakaian 30 hari.",
                      "Connect external AI agents (Claude, Cursor, Windsurf) via Streamable HTTP MCP, subscribe to webhooks, and review your 30-day usage ledger.",
                    )}
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => void loadEcosystemData(true)}
                aria-label={tr("Muat ulang integrasi & pemakaian", "Refresh integrations & usage")}
                className="p-2 rounded-xl border border-gray-200 dark:border-slate-700 bg-[#f8fafc] dark:bg-slate-800 text-gray-600 dark:text-slate-300 hover:bg-gray-100 dark:hover:bg-slate-700 cursor-pointer shrink-0"
              >
                <RefreshCw className={`w-4 h-4 ${ecoLoading ? "animate-spin" : ""}`} />
              </button>
            </div>

            <div className="ml-0 md:ml-9 space-y-6">
              {ecoError && (
                <div
                  role="alert"
                  className="rounded-xl border border-rose-200 dark:border-rose-900/60 bg-rose-50/80 dark:bg-rose-950/40 p-3.5 text-xs font-semibold text-rose-700 dark:text-rose-300 flex items-center gap-2"
                >
                  <AlertCircle className="w-4 h-4 shrink-0" />
                  <span>{ecoError}</span>
                </div>
              )}

              {/* Sub-card 1: MCP Endpoint & API Tokens */}
              <div className="rounded-2xl border border-gray-200/80 dark:border-slate-700/80 bg-[#f8fafc] dark:bg-slate-800/50 p-5 space-y-4">
                <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                  <div>
                    <h3 className="text-sm font-bold text-[#1e2a5e] dark:text-slate-100">
                      {tr("MCP Server & API Tokens", "MCP Server & API Tokens")}
                    </h3>
                    <p className="text-[11px] text-gray-500 dark:text-slate-400">
                      {tr(
                        "Gunakan header Authorization: Bearer <token> pada endpoint MCP di bawah.",
                        "Send Authorization: Bearer <token> to the Streamable HTTP MCP endpoint below.",
                      )}
                    </p>
                  </div>
                </div>

                {/* MCP Endpoint URL Box */}
                <div className="flex items-center gap-2 rounded-xl border border-gray-200 dark:border-slate-700 bg-white dark:bg-slate-900 px-3 py-2">
                  <code className="flex-1 text-xs font-mono text-[#1e2a5e] dark:text-blue-300 truncate">
                    {mcpEndpointUrl}
                  </code>
                  <button
                    type="button"
                    onClick={() => void copyToClipboard("mcp-url", mcpEndpointUrl)}
                    className="inline-flex items-center gap-1 rounded-lg px-2.5 py-1 text-[11px] font-bold bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-200 hover:bg-slate-200 dark:hover:bg-slate-700 cursor-pointer shrink-0"
                  >
                    {copiedKey === "mcp-url" ? (
                      <Check className="w-3.5 h-3.5 text-emerald-600 dark:text-emerald-400" />
                    ) : (
                      <Copy className="w-3.5 h-3.5" />
                    )}
                    {copiedKey === "mcp-url" ? tr("Tersalin", "Copied") : tr("Salin", "Copy")}
                  </button>
                </div>

                {/* One-time plainToken Display */}
                {createdPlainToken && (
                  <div
                    role="status"
                    className="rounded-xl border border-emerald-300 dark:border-emerald-700 bg-emerald-50/90 dark:bg-emerald-950/50 p-3.5 space-y-2"
                  >
                    <div className="flex items-center justify-between gap-2">
                      <p className="text-xs font-extrabold text-emerald-800 dark:text-emerald-300">
                        {tr(
                          "Token baru Anda (hanya ditampilkan sekali — salin sekarang!):",
                          "Your new token (shown once only — copy it now!):",
                        )}
                      </p>
                      <button
                        type="button"
                        onClick={() => setCreatedPlainToken(null)}
                        aria-label={tr("Tutup banner token", "Dismiss token banner")}
                        className="text-emerald-700 dark:text-emerald-300 hover:opacity-75 cursor-pointer"
                      >
                        <X className="w-4 h-4" />
                      </button>
                    </div>
                    <div className="flex items-center gap-2">
                      <code className="flex-1 text-xs font-mono bg-white/90 dark:bg-slate-900 px-3 py-2 rounded-lg border border-emerald-200 dark:border-emerald-800 text-emerald-900 dark:text-emerald-200 break-all">
                        {createdPlainToken}
                      </code>
                      <button
                        type="button"
                        onClick={() => void copyToClipboard("plain-token", createdPlainToken)}
                        className="inline-flex items-center gap-1 rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white px-3 py-2 text-xs font-bold shrink-0 cursor-pointer"
                      >
                        {copiedKey === "plain-token" ? (
                          <Check className="w-3.5 h-3.5" />
                        ) : (
                          <Copy className="w-3.5 h-3.5" />
                        )}
                        {copiedKey === "plain-token" ? tr("Tersalin", "Copied") : tr("Salin", "Copy")}
                      </button>
                    </div>
                  </div>
                )}

                {/* Create Token Form */}
                <form onSubmit={handleCreateToken} className="flex flex-col sm:flex-row gap-2">
                  <input
                    type="text"
                    maxLength={80}
                    value={newTokenName}
                    onChange={(e) => setNewTokenName(e.target.value)}
                    placeholder={tr("Nama token (mis. Claude Desktop)", "Token name (e.g. Claude Desktop)")}
                    className="flex-1 rounded-xl border border-gray-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-gray-900 dark:text-slate-100 px-3 py-2 text-xs outline-none focus:ring-2 focus:ring-[#2e42a5]/30"
                  />
                  <select
                    value={newTokenScope}
                    onChange={(e) =>
                      setNewTokenScope(e.target.value === "read" ? "read" : "read,write")
                    }
                    aria-label={tr("Cakupan API Token", "API Token Scope")}
                    className="rounded-xl border border-gray-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-gray-800 dark:text-slate-100 px-3 py-2 text-xs font-semibold outline-none"
                  >
                    <option value="read,write">read,write</option>
                    <option value="read">read</option>
                  </select>
                  <button
                    type="submit"
                    disabled={creatingToken}
                    className="inline-flex items-center justify-center gap-1.5 rounded-xl bg-[#2e42a5] dark:bg-blue-600 hover:bg-blue-800 dark:hover:bg-blue-500 text-white px-4 py-2 text-xs font-bold disabled:opacity-50 shrink-0 cursor-pointer"
                  >
                    {creatingToken ? (
                      <Loader2 className="w-3.5 h-3.5 animate-spin" />
                    ) : (
                      <Plus className="w-3.5 h-3.5" />
                    )}
                    {tr("Buat Token", "Generate Token")}
                  </button>
                </form>

                {/* Token List */}
                {ecoLoading ? (
                  <div className="flex items-center gap-2 text-xs text-gray-500 dark:text-slate-400">
                    <Loader2 className="w-3.5 h-3.5 animate-spin" />
                    {tr("Memuat API token...", "Loading API tokens...")}
                  </div>
                ) : tokens.length === 0 ? (
                  <p className="text-xs text-gray-500 dark:text-slate-400 italic">
                    {tr("Belum ada API token aktif.", "No active API tokens yet.")}
                  </p>
                ) : (
                  <div className="space-y-2">
                    {tokens.map((tok) => (
                      <div
                        key={tok.id}
                        className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-gray-200/80 dark:border-slate-700 bg-white dark:bg-slate-900/70 px-3.5 py-2.5"
                      >
                        <div className="min-w-0">
                          <div className="flex items-center gap-2">
                            <span className="text-xs font-bold text-gray-900 dark:text-slate-100 truncate">
                              {tok.name}
                            </span>
                            <span className="text-[10px] font-bold px-2 py-0.5 rounded-full bg-blue-50 dark:bg-blue-950/60 text-blue-700 dark:text-blue-300 border border-blue-200/70 dark:border-blue-800/60">
                              {tok.scopes}
                            </span>
                          </div>
                          <p className="text-[10px] text-gray-500 dark:text-slate-400 mt-0.5">
                            {tr("Dibuat:", "Created:")}{" "}
                            {new Date(tok.createdAt).toLocaleDateString(lang === "en" ? "en-US" : "id-ID")}
                            {" · "}
                            {tok.lastUsedAt
                              ? `${tr("Terakhir dipakai:", "Last used:")} ${new Date(
                                  tok.lastUsedAt,
                                ).toLocaleDateString(lang === "en" ? "en-US" : "id-ID")}`
                              : tr("Belum pernah dipakai", "Never used")}
                          </p>
                        </div>
                        <button
                          type="button"
                          onClick={() => void handleRevokeToken(tok.id)}
                          disabled={revokingTokenId === tok.id}
                          className="inline-flex items-center gap-1 rounded-lg border border-rose-200 dark:border-rose-900/60 bg-rose-50/70 dark:bg-rose-950/40 text-rose-700 dark:text-rose-300 px-2.5 py-1.5 text-[11px] font-bold hover:bg-rose-100 dark:hover:bg-rose-950/70 disabled:opacity-50 cursor-pointer"
                        >
                          {revokingTokenId === tok.id ? (
                            <Loader2 className="w-3 h-3 animate-spin" />
                          ) : (
                            <Trash2 className="w-3 h-3" />
                          )}
                          {tr("Cabut", "Revoke")}
                        </button>
                      </div>
                    ))}
                  </div>
                )}
              </div>

              {/* Sub-card 2: Outgoing Webhooks */}
              <div className="rounded-2xl border border-gray-200/80 dark:border-slate-700/80 bg-[#f8fafc] dark:bg-slate-800/50 p-5 space-y-4">
                <div className="flex items-start gap-2">
                  <Webhook className="w-4 h-4 text-[#2e42a5] dark:text-blue-400 shrink-0 mt-0.5" />
                  <div>
                    <h3 className="text-sm font-bold text-[#1e2a5e] dark:text-slate-100">
                      {tr("Outgoing Webhooks (HMAC-SHA256)", "Outgoing Webhooks (HMAC-SHA256)")}
                    </h3>
                    <p className="text-[11px] text-gray-500 dark:text-slate-400">
                      {tr(
                        "Kirim payload JSON bertanda tangan X-LockIn-Signature ke URL HTTPS publik (dilindungi SSRF guard).",
                        "Deliver signed X-LockIn-Signature JSON payloads to public HTTPS endpoints (SSRF-protected).",
                      )}
                    </p>
                  </div>
                </div>

                {createdSigningSecret && (
                  <div
                    role="status"
                    className="rounded-xl border border-emerald-300 dark:border-emerald-700 bg-emerald-50/90 dark:bg-emerald-950/50 p-3.5 space-y-2"
                  >
                    <div className="flex items-center justify-between gap-2">
                      <p className="text-xs font-extrabold text-emerald-800 dark:text-emerald-300">
                        {tr(
                          "Signing Secret webhook (hanya ditampilkan sekali):",
                          "Webhook Signing Secret (shown once only):",
                        )}
                      </p>
                      <button
                        type="button"
                        onClick={() => setCreatedSigningSecret(null)}
                        aria-label={tr("Tutup banner signing secret", "Dismiss signing secret banner")}
                        className="text-emerald-700 dark:text-emerald-300 hover:opacity-75 cursor-pointer"
                      >
                        <X className="w-4 h-4" />
                      </button>
                    </div>
                    <div className="flex items-center gap-2">
                      <code className="flex-1 text-xs font-mono bg-white/90 dark:bg-slate-900 px-3 py-2 rounded-lg border border-emerald-200 dark:border-emerald-800 text-emerald-900 dark:text-emerald-200 break-all">
                        {createdSigningSecret}
                      </code>
                      <button
                        type="button"
                        onClick={() => void copyToClipboard("wh-secret", createdSigningSecret)}
                        className="inline-flex items-center gap-1 rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white px-3 py-2 text-xs font-bold shrink-0 cursor-pointer"
                      >
                        {copiedKey === "wh-secret" ? (
                          <Check className="w-3.5 h-3.5" />
                        ) : (
                          <Copy className="w-3.5 h-3.5" />
                        )}
                        {copiedKey === "wh-secret" ? tr("Tersalin", "Copied") : tr("Salin", "Copy")}
                      </button>
                    </div>
                  </div>
                )}

                <form onSubmit={handleCreateWebhook} className="space-y-3">
                  <div className="flex flex-col sm:flex-row gap-2">
                    <input
                      type="url"
                      value={newWebhookUrl}
                      onChange={(e) => setNewWebhookUrl(e.target.value)}
                      placeholder="https://example.com/webhooks/lockin"
                      className="flex-1 rounded-xl border border-gray-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-gray-900 dark:text-slate-100 px-3 py-2 text-xs outline-none focus:ring-2 focus:ring-[#2e42a5]/30"
                    />
                    <button
                      type="submit"
                      disabled={creatingWebhook}
                      className="inline-flex items-center justify-center gap-1.5 rounded-xl bg-[#2e42a5] dark:bg-blue-600 hover:bg-blue-800 dark:hover:bg-blue-500 text-white px-4 py-2 text-xs font-bold disabled:opacity-50 shrink-0 cursor-pointer"
                    >
                      {creatingWebhook ? (
                        <Loader2 className="w-3.5 h-3.5 animate-spin" />
                      ) : (
                        <Plus className="w-3.5 h-3.5" />
                      )}
                      {tr("Tambah Webhook", "Add Webhook")}
                    </button>
                  </div>
                  <div className="flex flex-wrap gap-2">
                    {WEBHOOK_EVENT_OPTIONS.map((ev) => {
                      const active = newWebhookEvents.includes(ev.id);
                      return (
                        <button
                          key={ev.id}
                          type="button"
                          role="checkbox"
                          aria-checked={active}
                          onClick={() => toggleWebhookEventChoice(ev.id)}
                          className={`inline-flex items-center gap-1.5 rounded-lg px-2.5 py-1 text-[11px] font-bold border transition-colors cursor-pointer ${
                            active
                              ? "border-[#2e42a5] dark:border-blue-500 bg-blue-50 dark:bg-blue-950/60 text-[#1e2a5e] dark:text-blue-200"
                              : "border-gray-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-gray-600 dark:text-slate-400"
                          }`}
                        >
                          <span
                            className={`w-3.5 h-3.5 rounded flex items-center justify-center border ${
                              active
                                ? "bg-[#2e42a5] dark:bg-blue-500 border-transparent text-white"
                                : "border-gray-300 dark:border-slate-600"
                            }`}
                          >
                            {active && <Check className="w-2.5 h-2.5 stroke-[3]" />}
                          </span>
                          <span>{lang === "en" ? ev.labelEn : ev.labelId}</span>
                        </button>
                      );
                    })}
                  </div>
                </form>

                {ecoLoading ? (
                  <div className="flex items-center gap-2 text-xs text-gray-500 dark:text-slate-400">
                    <Loader2 className="w-3.5 h-3.5 animate-spin" />
                    {tr("Memuat webhook...", "Loading webhooks...")}
                  </div>
                ) : webhooks.length === 0 ? (
                  <p className="text-xs text-gray-500 dark:text-slate-400 italic">
                    {tr("Belum ada endpoint webhook terdaftar.", "No webhook endpoints configured yet.")}
                  </p>
                ) : (
                  <div className="space-y-2">
                    {webhooks.map((wh) => (
                      <div
                        key={wh.id}
                        className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-gray-200/80 dark:border-slate-700 bg-white dark:bg-slate-900/70 px-3.5 py-2.5"
                      >
                        <div className="min-w-0 flex-1">
                          <p className="text-xs font-bold font-mono text-gray-900 dark:text-slate-100 truncate">
                            {wh.url}
                          </p>
                          <div className="flex flex-wrap items-center gap-1 mt-1">
                            {wh.events.map((ev) => (
                              <span
                                key={`${wh.id}-${ev}`}
                                className="text-[10px] font-semibold px-1.5 py-0.5 rounded bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-300"
                              >
                                {ev}
                              </span>
                            ))}
                          </div>
                        </div>
                        <div className="flex items-center gap-2 shrink-0">
                          <button
                            type="button"
                            role="switch"
                            aria-checked={wh.enabled}
                            aria-label={
                              wh.enabled
                                ? tr(`Nonaktifkan webhook ${wh.url}`, `Disable webhook ${wh.url}`)
                                : tr(`Aktifkan webhook ${wh.url}`, `Enable webhook ${wh.url}`)
                            }
                            disabled={busyWebhookId === wh.id}
                            onClick={() => void handleToggleWebhook(wh)}
                            className={`px-2.5 py-1 rounded-lg text-[11px] font-bold transition-colors cursor-pointer disabled:opacity-50 ${
                              wh.enabled
                                ? "bg-emerald-100 dark:bg-emerald-950/60 text-emerald-700 dark:text-emerald-300"
                                : "bg-slate-100 dark:bg-slate-800 text-slate-500 dark:text-slate-400"
                            }`}
                          >
                            {wh.enabled ? tr("Aktif", "Enabled") : tr("Nonaktif", "Paused")}
                          </button>
                          <button
                            type="button"
                            onClick={() => void handleDeleteWebhook(wh.id)}
                            disabled={busyWebhookId === wh.id}
                            aria-label={tr(`Hapus webhook ${wh.url}`, `Delete webhook ${wh.url}`)}
                            className="p-1.5 rounded-lg border border-rose-200 dark:border-rose-900/60 bg-rose-50/70 dark:bg-rose-950/40 text-rose-600 dark:text-rose-400 hover:bg-rose-100 dark:hover:bg-rose-950/70 disabled:opacity-50 cursor-pointer"
                          >
                            {busyWebhookId === wh.id ? (
                              <Loader2 className="w-3.5 h-3.5 animate-spin" />
                            ) : (
                              <Trash2 className="w-3.5 h-3.5" />
                            )}
                          </button>
                        </div>
                      </div>
                    ))}
                  </div>
                )}
              </div>

              {/* Sub-card 3: 30-Day Usage Ledger (§4.3) */}
              <div className="rounded-2xl border border-gray-200/80 dark:border-slate-700/80 bg-[#f8fafc] dark:bg-slate-800/50 p-5 space-y-4">
                <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                  <div className="flex items-start gap-2">
                    <BarChart3 className="w-4 h-4 text-[#2e42a5] dark:text-blue-400 shrink-0 mt-0.5" />
                    <div>
                      <h3 className="text-sm font-bold text-[#1e2a5e] dark:text-slate-100">
                        {tr("Usage Ledger (30 Hari Terakhir)", "Usage Ledger (Last 30 Days)")}
                      </h3>
                      <p className="text-[11px] text-gray-500 dark:text-slate-400">
                        {tr(
                          "Transparansi pemakaian API Cloud vs AI/STT Lokal.",
                          "Transparent breakdown of Cloud API vs Local AI/STT usage.",
                        )}
                      </p>
                    </div>
                  </div>
                  <span className="inline-flex items-center gap-1.5 text-[11px] font-bold px-2.5 py-1 rounded-full bg-emerald-100/90 dark:bg-emerald-950/70 text-emerald-700 dark:text-emerald-300 border border-emerald-200 dark:border-emerald-800 shrink-0 self-start">
                    <ShieldCheck className="w-3.5 h-3.5" />
                    {tr("Tanpa Paywall · AI Lokal Exempt", "Zero Paywall · Local AI Exempt")}
                  </span>
                </div>

                <p className="text-[11px] font-medium text-gray-600 dark:text-slate-300 bg-white dark:bg-slate-900/70 border border-gray-200/70 dark:border-slate-700 rounded-xl px-3.5 py-2.5">
                  {tr(
                    "LockIn tidak menerapkan paywall atau pemblokiran fitur. Semua pemakaian AI Lokal (llama.cpp) dan Whisper Lokal dicatat sebagai Local Exempt (bebas kuota cloud 100%).",
                    "LockIn enforces zero paywalls and never blocks features. All Local AI (llama.cpp) and Local Whisper runs are tracked as Local Exempt (100% exempt from cloud usage).",
                  )}
                </p>

                {usage ? (
                  <>
                    <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                      <div className="rounded-xl border border-gray-200 dark:border-slate-700 bg-white dark:bg-slate-900/70 p-3.5">
                        <p className="text-[11px] font-bold text-gray-500 dark:text-slate-400">
                          {tr("Cloud Units (30h)", "Cloud Units (30d)")}
                        </p>
                        <p className="text-xl font-extrabold text-[#2e42a5] dark:text-blue-400 tabular-nums mt-0.5">
                          {usage.cloudUnits.toLocaleString(lang === "en" ? "en-US" : "id-ID")}
                        </p>
                      </div>
                      <div className="rounded-xl border border-emerald-200/80 dark:border-emerald-900/60 bg-emerald-50/50 dark:bg-emerald-950/30 p-3.5">
                        <p className="text-[11px] font-bold text-emerald-700 dark:text-emerald-300">
                          {tr("Local Exempt Units", "Local Exempt Units")}
                        </p>
                        <p className="text-xl font-extrabold text-emerald-700 dark:text-emerald-300 tabular-nums mt-0.5">
                          {usage.localExemptUnits.toLocaleString(lang === "en" ? "en-US" : "id-ID")}
                        </p>
                      </div>
                      <div className="rounded-xl border border-gray-200 dark:border-slate-700 bg-white dark:bg-slate-900/70 p-3.5">
                        <p className="text-[11px] font-bold text-gray-500 dark:text-slate-400">
                          {tr("Total Units (30h)", "Total Units (30d)")}
                        </p>
                        <p className="text-xl font-extrabold text-gray-900 dark:text-slate-100 tabular-nums mt-0.5">
                          {usage.totalUnits.toLocaleString(lang === "en" ? "en-US" : "id-ID")}
                        </p>
                      </div>
                    </div>

                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                      {usageCategories.map((cat) => {
                        const meta = categoryLabels[cat.category] || {
                          label: cat.category,
                          unit: "unit",
                        };
                        return (
                          <div
                            key={cat.category}
                            className="flex items-center justify-between gap-2 rounded-xl border border-gray-200/70 dark:border-slate-700/80 bg-white dark:bg-slate-900/60 px-3 py-2 text-xs"
                          >
                            <div className="min-w-0">
                              <p className="font-bold text-gray-800 dark:text-slate-200 truncate">
                                {meta.label}
                              </p>
                              <p className="text-[10px] text-gray-500 dark:text-slate-400">
                                {cat.count}x · Cloud: {cat.cloudUnits} {meta.unit} ·{" "}
                                <span className="text-emerald-600 dark:text-emerald-400 font-semibold">
                                  Local: {cat.localExemptUnits} {meta.unit}
                                </span>
                              </p>
                            </div>
                            <span className="text-xs font-extrabold text-gray-900 dark:text-slate-100 tabular-nums shrink-0">
                              {cat.totalUnits}
                            </span>
                          </div>
                        );
                      })}
                    </div>
                  </>
                ) : (
                  !ecoLoading && (
                    <p className="text-xs text-gray-500 dark:text-slate-400 italic">
                      {tr("Data pemakaian belum tersedia.", "Usage data is not available yet.")}
                    </p>
                  )
                )}
              </div>
            </div>
          </section>

          <section className="mt-10 pt-8 border-t border-gray-100 dark:border-slate-800">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
              <div className="flex items-start gap-3">
                <Trash2 className="w-6 h-6 text-rose-500 dark:text-rose-400 shrink-0" />
                <div>
                  <h2 className="text-base font-bold text-[#2e42a5] dark:text-blue-400">
                    {t("settings.localDataTitle")}
                  </h2>
                  <p className="text-[13px] text-gray-500 dark:text-slate-400 mt-0.5">
                    {t("settings.localDataSub")}
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={handleClearLocalData}
                disabled={clearingLocal}
                className="inline-flex items-center justify-center gap-2 rounded-xl border border-rose-200 dark:border-rose-900/60 bg-rose-50/70 dark:bg-rose-950/40 text-rose-700 dark:text-rose-300 px-4 py-2.5 text-xs font-bold hover:bg-rose-100 dark:hover:bg-rose-950/70 transition-colors disabled:opacity-50 shrink-0 cursor-pointer"
              >
                {clearingLocal ? <Loader2 className="w-4 h-4 animate-spin" /> : <Trash2 className="w-4 h-4" />}
                {clearingLocal ? t("settings.clearingLocal") : t("settings.clearLocalBtn")}
              </button>
            </div>
          </section>

          <div className="mt-12 pt-6 flex flex-wrap items-center justify-end gap-4">
            {isEditing ? (
              <>
                <button
                  type="button"
                  onClick={handleCancel}
                  disabled={isSaving}
                  className="bg-white dark:bg-slate-800 border border-gray-200 dark:border-slate-700 text-gray-700 dark:text-slate-200 px-7 py-2.5 rounded-xl text-sm font-bold flex items-center gap-2 hover:bg-gray-50 dark:hover:bg-slate-700 transition-colors shadow-sm cursor-pointer"
                >
                  <X className="w-4 h-4" /> {t("common.cancel")}
                </button>
                <button
                  type="button"
                  onClick={handleSave}
                  disabled={isSaving}
                  className="bg-green-600 text-white px-7 py-2.5 rounded-xl text-sm font-bold flex items-center gap-2 hover:bg-green-700 transition-colors shadow-sm min-w-[120px] justify-center cursor-pointer"
                >
                  {isSaving ? (
                    <Loader2 className="w-4 h-4 animate-spin" />
                  ) : (
                    <>
                      <Save className="w-4 h-4" /> {t("common.save")}
                    </>
                  )}
                </button>
              </>
            ) : (
              <>
                <button
                  type="button"
                  onClick={() => setIsEditing(true)}
                  className="bg-[#2e42a5] dark:bg-blue-600 text-white px-7 py-2.5 rounded-xl text-sm font-bold flex items-center gap-2 hover:bg-blue-800 dark:hover:bg-blue-500 transition-colors shadow-sm cursor-pointer"
                >
                  <Edit className="w-4 h-4" /> {t("common.edit")}
                </button>
                <button
                  type="button"
                  onClick={async () => {
                    try {
                      await window.lockinApp?.clearLocalData?.();
                    } catch {
                      // Ignore bridge error during logout
                    }
                    await logoutUser();
                    router.replace("/login");
                    router.refresh();
                  }}
                  className="bg-white dark:bg-slate-800 border border-gray-200 dark:border-slate-700 text-[#1e2a5e] dark:text-slate-200 px-7 py-2.5 rounded-xl text-sm font-bold flex items-center gap-2 hover:bg-gray-50 dark:hover:bg-slate-700 transition-colors shadow-sm cursor-pointer"
                >
                  <LogOut className="w-4 h-4" /> {t("settings.logoutBtn")}
                </button>
              </>
            )}
          </div>
        </div>
      </div>
      <Toast state={toast} onClose={() => setToast(null)} />
    </div>
  );
}
