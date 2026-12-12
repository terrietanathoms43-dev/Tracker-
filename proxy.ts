import { NextResponse, type NextRequest } from "next/server";

// The request path as a header, so lib/viewer.ts's signed-out redirect can send /login a callbackUrl —
// a shared link (a task, a proposal) survives the sign-in detour instead of landing on /home.
export function proxy(request: NextRequest) {
  let path = request.nextUrl.pathname + request.nextUrl.search;
  // Internal requests to a prerendered dynamic page arrive under the route's pattern (/tasks/[id]) —
  // a server action's POST does, for one. The Referer names where the visitor actually is then.
  if (path.includes("[")) {
    const referer = request.headers.get("referer");
    path = referer?.startsWith(request.nextUrl.origin) ? referer.slice(request.nextUrl.origin.length) : "";
  }
  const headers = new Headers(request.headers);
  headers.set("x-trackwise-path", path);
  return NextResponse.next({ request: { headers } });
}

export const config = {
  matcher: "/((?!api|_next/static|_next/image|trackwise-assets|.*\\..*).*)",
};
