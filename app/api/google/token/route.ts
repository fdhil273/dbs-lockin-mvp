import { NextRequest, NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { getSessionUserId } from "@/lib/session";
import {
  getValidGoogleAccessToken,
  hasCalendarScope,
  isGoogleOAuthConfigured,
} from "@/lib/google-workspace";

function jsonNoStore(body: unknown, status = 200): NextResponse {
  return NextResponse.json(body, {
    status,
    headers: {
      "Cache-Control": "no-store, private",
      Pragma: "no-cache",
    },
  });
}

export async function GET(req: NextRequest) {
  const userId = await getSessionUserId();
  if (!userId) {
    return jsonNoStore({ error: "Anda belum login!" }, 401);
  }

  const configured = isGoogleOAuthConfigured();
  const includeToken = req.nextUrl.searchParams.get("includeToken") === "1";
  const pickerApiKey = process.env.NEXT_PUBLIC_GOOGLE_API_KEY?.trim() || "";
  const clientId = process.env.GOOGLE_CLIENT_ID?.trim() || "";

  const conn = await prisma.googleConnection.findUnique({ where: { userId } });
  if (!conn) {
    return jsonNoStore({
      configured,
      connected: false,
      email: null,
      scopes: "",
      hasCalendarScope: false,
      pickerApiKey,
      clientId,
    });
  }

  const calendarAllowed = hasCalendarScope(conn.scopes);

  if (!includeToken) {
    return jsonNoStore({
      configured,
      connected: true,
      email: conn.googleEmail,
      scopes: conn.scopes,
      hasCalendarScope: calendarAllowed,
      pickerApiKey,
      clientId,
    });
  }

  try {
    const fresh = await getValidGoogleAccessToken(userId);
    if (!fresh) {
      return jsonNoStore({
        configured,
        connected: false,
        email: null,
        scopes: "",
        hasCalendarScope: false,
        pickerApiKey,
        clientId,
      });
    }
    return jsonNoStore({
      configured,
      connected: true,
      email: fresh.email,
      scopes: fresh.scopes,
      hasCalendarScope: hasCalendarScope(fresh.scopes),
      pickerApiKey,
      clientId,
      accessToken: fresh.accessToken,
    });
  } catch (error) {
    const msg =
      error instanceof Error && !/prisma|postgres|database|scrypt|secret/i.test(error.message)
        ? error.message
        : "Gagal menyegarkan token Google.";
    return jsonNoStore(
      {
        configured,
        connected: true,
        email: conn.googleEmail,
        scopes: conn.scopes,
        hasCalendarScope: calendarAllowed,
        pickerApiKey,
        clientId,
        error: msg,
      },
      401,
    );
  }
}
