import { NextResponse, type NextRequest } from "next/server";
import { isAuthorized } from "./lib/auth";

// Cron routes check CRON_SECRET and /api/mcp checks MUSE_TOKEN themselves.
const OWN_SECRET = /^\/(api\/cron\/|api\/mcp)/;

export function middleware(req: NextRequest) {
  // Stopped by Saran 2026-12-07: every page, button, cron, Muse and extension call gets 503 until APP_RUNNING=1.
  if (process.env.APP_RUNNING !== "1") return new NextResponse("New Horizon is stopped.", { status: 503 });
  if (OWN_SECRET.test(req.nextUrl.pathname)) return NextResponse.next();
  if (isAuthorized(req.headers.get("authorization"), process.env.APP_PASSWORD)) return NextResponse.next();
  return new NextResponse("Sign in required", { status: 401, headers: { "WWW-Authenticate": 'Basic realm="New Horizon"' } });
}

export const config = {
  matcher: ["/((?!api/cron/|api/mcp|_next/static|_next/image|favicon.ico).*)", "/api/cron/:path*", "/api/mcp"],
};
