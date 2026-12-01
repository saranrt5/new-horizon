import { NextResponse, type NextRequest } from "next/server";
import { isAuthorized } from "./lib/auth";

export function middleware(req: NextRequest) {
  if (isAuthorized(req.headers.get("authorization"), process.env.APP_PASSWORD)) return NextResponse.next();
  return new NextResponse("Sign in required", { status: 401, headers: { "WWW-Authenticate": 'Basic realm="New Horizon"' } });
}

// Cron routes check CRON_SECRET and /api/mcp checks MUSE_TOKEN themselves.
export const config = { matcher: ["/((?!api/cron/|api/mcp|_next/static|_next/image|favicon.ico).*)"] };
