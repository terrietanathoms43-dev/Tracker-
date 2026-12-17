import { NextResponse, type NextRequest } from "next/server";

// The request path as a header, so lib/viewer.ts's signed-out redirect can send /login a callbackUrl —
// a shared link (a task, a proposal) survives the sign-in detour instead of landing on /home.
export function proxy(request: NextRequest) {
  let path = request.nextUrl.pathname + request.nextUrl.search;
  // Internal requests — a server action's POST above all — can arrive under a route's pattern
  // (/tasks/[id]) or a bare URL that is not where the visitor is; the Referer names the real page
  // then. Without it a stray POST to /login would look like a bare /login visit and its redirect
  // could wipe a callbackUrl already sitting in the address bar.
  if (path.includes("[") || (request.method !== "GET" && request.method !== "HEAD")) {
    const referer = request.headers.get("referer");
    if (referer?.startsWith(request.nextUrl.origin)) path = referer.slice(request.nextUrl.origin.length);
    else if (path.includes("[")) path = "";
  }
  const headers = new Headers(request.headers);
  headers.set("x-trackwise-path", path);
  return NextResponse.next({ request: { headers } });
}

export const config = {
  matcher: "/((?!api|_next/static|_next/image|trackwise-assets|.*\\..*).*)",
};
