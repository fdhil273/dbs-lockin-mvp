import path from "node:path";

/**
 * Returns the persistent upload directory (Electron userData/uploads in desktop builds,
 * or <cwd>/public/uploads during local web dev).
 */
export function getUploadsRoot(): string {
  return process.env.LOCAL_UPLOADS_DIR?.trim() || path.join(process.cwd(), "public", "uploads");
}
