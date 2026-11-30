// Model default + fallback. Gemini bisa menjawab 503 "high demand" atau 404
// "model no longer available" kapan saja; tanpa cadangan, satu gangguan kecil
// membuat seluruh fitur AI (triage, MoM, scan struk, OCR) gagal.
const MODEL_UTAMA = () => (process.env.GEMINI_MODEL || "").trim() || "gemini-3.5-flash-lite";

// Nama model yang benar-benar terdaftar di kunci ini (dicek via /v1beta/models).
const MODEL_CADANGAN = [
  "gemini-3.5-flash-lite",
  "gemini-flash-lite-latest",
  "gemini-3.1-flash-lite",
];

export function getGeminiModel(): string {
  return MODEL_UTAMA();
}

/** Urutan model yang dicoba: model aktif dulu, lalu cadangan yang berbeda. */
export function getGeminiModelChain(): string[] {
  const utama = MODEL_UTAMA();
  const dariEnv = (process.env.GEMINI_MODEL_FALLBACK || "")
    .split(",")
    .map((x) => x.trim())
    .filter(Boolean);
  const urut = [utama, ...dariEnv, ...MODEL_CADANGAN];
  return [...new Set(urut)];
}

export function getGeminiApiKey(): string {
  return (process.env.GEMINI_API_KEY || "").trim();
}

export function getDeepgramApiKey(): string {
  return (process.env.DEEPGRAM_API_KEY || process.env.NEXT_PUBLIC_DEEPGRAM_API_KEY || "").trim();
}
