export function getGeminiModel(): string {
  return (process.env.GEMINI_MODEL || "").trim() || "gemini-3.5-flash-lite";
}

export function getGeminiApiKey(): string {
  return (process.env.GEMINI_API_KEY || "").trim();
}

export function getDeepgramApiKey(): string {
  return (process.env.DEEPGRAM_API_KEY || process.env.NEXT_PUBLIC_DEEPGRAM_API_KEY || "").trim();
}
