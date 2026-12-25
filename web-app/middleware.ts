import { NextResponse } from "next/server";
import type { NextRequest } from "next/server";
import { loadSnapshot, pickForMatch } from "@/lib/snapshot.mjs";
import {
  buildMatchSlug,
  hydrateMatchTeams,
  parseMatchIdFromParam,
} from "@/lib/matchSlug";
import { resolveMatchForPick } from "@/lib/seo";

export const config = { matcher: ["/match/:path*"] };

export async function middleware(request: NextRequest) {
  if (request.method !== "GET" && request.method !== "HEAD") {
    return NextResponse.next();
  }

  const matched = request.nextUrl.pathname.match(/^\/match\/([^/]+)$/);
  if (!matched) {
    return NextResponse.next();
  }

  const rawParam = matched[1];
  let decodedParam: string;
  try {
    decodedParam = decodeURIComponent(rawParam);
  } catch {
    return NextResponse.next();
  }

  const matchId = parseMatchIdFromParam(decodedParam);
  if (matchId == null) {
    return NextResponse.next();
  }

  try {
    const snapshot = await loadSnapshot();
    const pick = pickForMatch(snapshot, matchId);
    if (!pick) {
      return NextResponse.next();
    }

    const resolved = resolveMatchForPick(pick, snapshot);
    const match = hydrateMatchTeams(resolved, snapshot);
    const canonicalSlug = buildMatchSlug(match, matchId);
    if (canonicalSlug !== String(matchId) && rawParam !== canonicalSlug) {
      const url = request.nextUrl.clone();
      url.pathname = `/match/${canonicalSlug}`;
      if (/^\d+$/.test(decodedParam)) {
        return NextResponse.redirect(url, 301);
      }
      const response = NextResponse.redirect(url, 302);
      response.headers.set("Cache-Control", "no-store");
      return response;
    }
  } catch {
    return NextResponse.next();
  }

  return NextResponse.next();
}
