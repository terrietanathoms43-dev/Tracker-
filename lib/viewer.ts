import "server-only";
import { headers } from "next/headers";
import { redirect } from "next/navigation";
import { cache } from "react";
import { GuardError } from "@/lib/action-result";
import { auth } from "@/lib/auth";
import { getOrgConfig } from "@/lib/dal/org-config";
import { statusCatalogsFor } from "@/lib/dal/statuses";
import { listMemberships, type Membership } from "@/lib/dal/orgs";
import { readActiveOrgCookie, tryRewriteActiveOrgCookie } from "@/lib/org-cookie";
import type { Viewer } from "@/lib/permissions";
import { safeTimeZone } from "@/lib/time";

// Who is asking, and in which workspace. Resolved once per request (React cache) and handed to every
// DAL function and action, so scoping by workspace is never left to a screen.

export type SessionUser = { id: string; name: string | null; email: string; image: string | null; timezone: string | null };

export type ViewerContext = {
  viewer: Viewer;
  user: SessionUser;
  org: Membership;
  /** Every workspace the user belongs to, for the switcher. */
  orgs: Membership[];
};

type Resolved = { status: "signed-out" } | { status: "no-org"; user: SessionUser } | ({ status: "ok" } & ViewerContext);

/**
 * The signed-in user, from Better Auth's session (the signed cookie checked against the sessions table).
 * `disableRefresh` keeps reads pure: a page render never extends a session or sets a cookie.
 */
export const getSessionUser = cache(async (): Promise<SessionUser | null> => {
  const result = await auth.api.getSession({ headers: await headers(), query: { disableRefresh: true, disableCookieCache: true } });
  if (!result) return null;
  const { user } = result;
  return { id: user.id, name: user.name || null, email: user.email, image: user.image ?? null, timezone: user.timezone ?? null };
});

/**
 * Resolves the active workspace: the `trackwise.org` cookie when the user really is a member of that
 * workspace, otherwise their oldest membership (and the cookie is rewritten where that is possible).
 */
const resolve = cache(async (): Promise<Resolved> => {
  const user = await getSessionUser();
  if (user === null) return { status: "signed-out" };

  const [memberships, wanted] = await Promise.all([listMemberships(user.id), readActiveOrgCookie()]);
  if (memberships.length === 0) return { status: "no-org", user };

  const org = memberships.find((membership) => membership.orgId === wanted) ?? memberships[0];
  if (org.orgId !== wanted) await tryRewriteActiveOrgCookie(org.orgId);
  const [config, catalogs] = await Promise.all([getOrgConfig(org.orgId), statusCatalogsFor(org.orgId)]);

  return {
    status: "ok",
    viewer: { userId: user.id, orgId: org.orgId, orgRole: org.role, timezone: safeTimeZone(user.timezone ?? org.timezone), toggles: config.permissionOverrides, limits: config.limits, statuses: catalogs.default, catalogs },
    user,
    org,
    orgs: memberships,
  };
});

/** The viewer for the active workspace, or null (signed out, or no workspace yet). */
export async function getViewer(): Promise<Viewer | null> {
  const resolved = await resolve();
  return resolved.status === "ok" ? resolved.viewer : null;
}

/** The full context for the active workspace, or null. */
export async function getViewerContext(): Promise<ViewerContext | null> {
  const resolved = await resolve();
  return resolved.status === "ok" ? { viewer: resolved.viewer, user: resolved.user, org: resolved.org, orgs: resolved.orgs } : null;
}

/** Send a signed-out visitor to /login naming where they were headed (proxy.ts stamps x-trackwise-path on every page request); the login page sends them back afterwards. */
async function loginRedirect(): Promise<never> {
  const reqHeaders = await headers();
  const path = reqHeaders.get("x-trackwise-path");
  // A page request's path always stamps, so an unusable one means a stray request — an action POST
  // to a route's pattern or an /api call. Redirecting it still navigates the browser, which can
  // wipe a callbackUrl already on /login; the Referer names the page the visitor is actually on,
  // and a request with neither simply fails instead of moving anyone.
  if (path === null || path === "" || path.includes("[")) {
    const referer = reqHeaders.get("referer");
    const hosts = [reqHeaders.get("host"), reqHeaders.get("x-forwarded-host")].filter((h) => h !== null);
    let back: string | null = null;
    if (referer !== null && hosts.length > 0) {
      try {
        const url = new URL(referer);
        if (hosts.includes(url.host)) back = url.pathname + url.search;
      } catch {
        back = null;
      }
    }
    if (back !== null) redirect(back);
    throw new GuardError("unauthorized");
  }
  // An action fired from the login page itself (one rides along after sign-out) redirects back to
  // that very URL — verbatim, so its callbackUrl survives instead of nesting or resetting.
  if (path === "/login" || path.startsWith("/login?")) redirect(path);
  redirect(`/login?callbackUrl=${encodeURIComponent(path)}`);
}

/**
 * Signed-in user with a workspace, or a redirect to /login or, without a workspace, to /home (which shows how to
 * get one: create it, or accept an invitation).
 */
export async function requireViewerContext(): Promise<ViewerContext> {
  const resolved = await resolve();
  if (resolved.status === "signed-out") return loginRedirect();
  if (resolved.status === "no-org") redirect("/home");
  return { viewer: resolved.viewer, user: resolved.user, org: resolved.org, orgs: resolved.orgs };
}

export async function requireViewer(): Promise<Viewer> {
  return (await requireViewerContext()).viewer;
}

/** Signed in, workspace or not (onboarding, invitations). */
export async function requireUser(): Promise<SessionUser> {
  const user = await getSessionUser();
  if (user === null) return loginRedirect();
  return user;
}
