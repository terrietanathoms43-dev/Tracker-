import { NextResponse, type NextRequest } from "next/server";

// The request path as a header, so lib/viewer.ts's signed-out redirect can send /login a callbackUrl —
// a shared link (a task, a proposal) survives the sign-in detour instead of landing on /home.
export function proxy(request: NextRequest) {
  const headers = new Headers(request.headers);
  headers.set("x-trackwise-path", request.nextUrl.pathname + request.nextUrl.search);
  return NextResponse.next({ request: { headers } });
}

export const config = {
  matcher: "/((?!api|_next/static|_next/image|trackwise-assets|.*\\..*).*)",
};
