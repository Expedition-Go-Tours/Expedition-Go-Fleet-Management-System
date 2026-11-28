import { after } from "next/server";
import { cookies, headers } from "next/headers";
import { redirect } from "next/navigation";
import { cache } from "react";

import { ApiError } from "@/lib/api/errors";
import { isTrustedOrigin, requestOrigin, verifyCsrfAny } from "@/lib/auth/csrf";
import {
  CSRF_HEADER,
  csrfCookieName,
  hashSessionToken,
  isPrivileged,
  isSessionActive,
  sessionCookieName,
} from "@/lib/auth/session";
import { rolesHavePermission, type PermissionKey } from "@/lib/auth/permissions";
import type { AuthContext } from "@/lib/auth/types";
import { serverEnv } from "@/lib/env";
import { getSession, touchSession } from "@/lib/repos/sessions";
import { getUserById } from "@/lib/repos/users";

/**
 * Server-side guard layer (AUTHENTICATION_AUTHORIZATION.md §9).
 *
 *   requireAuthContext() → requirePermission("permission:key") → authorizeResource(...)
 *
 * Every protected request validates the session and reloads the user, so
 * suspension/disablement/revocation take effect on the next request. Within a
 * single request the result is memoised with React `cache()` — the app layout
 * and the page both ask, but Firestore is hit only once. "Last seen" is
 * throttled and written after the response so it never delays navigation.
 */

/** Last-seen is telemetry, not authorization: refresh at most once per 5 min. */
const LAST_SEEN_REFRESH_MS = 5 * 60 * 1000;

export function secureCookies(): boolean {
  return process.env.NODE_ENV === "production" || serverEnv.appUrl.startsWith("https://");
}

function scheduleSessionTouch(tokenHash: string, lastSeenAt: Date, now: Date): void {
  if (now.getTime() - lastSeenAt.getTime() < LAST_SEEN_REFRESH_MS) return;

  const touch = () => {
    void touchSession(tokenHash, now).catch(() => {
      // Revocation is checked on every request; a failed telemetry write must
      // never break a page render or API call.
    });
  };

  try {
    after(touch);
  } catch {
    // `after()` requires a request scope (tests/scripts have none). Stay detached.
    touch();
  }
}

/** Load and validate the current session + active user, or null. */
export const getAuthContext = cache(async function getAuthContext(): Promise<AuthContext | null> {
  const store = await cookies();
  const rawToken = store.get(sessionCookieName(secureCookies()))?.value;
  if (!rawToken) return null;

  const tokenHash = hashSessionToken(rawToken, serverEnv.sessionSecret);
  const session = await getSession(tokenHash);
  if (!session) return null;

  const now = new Date();
  if (!isSessionActive(session)) return null;

  const user = await getUserById(session.userId);
  if (!user) return null;

  // Allow INVITED users only if they have a mustChangePassword session (temp-password onboarding).
  const pendingPasswordChange = session.mustChangePassword === true;
  if (user.status !== "ACTIVE" && !(user.status === "INVITED" && pendingPasswordChange)) {
    return null;
  }

  scheduleSessionTouch(tokenHash, session.lastSeenAt, now);

  return {
    user,
    session: { ...session, lastSeenAt: now },
    isPrivileged: isPrivileged(user.roles),
  };
});

/** Like getAuthContext but throws 401 when there is no valid session. */
export async function requireAuthContext(): Promise<AuthContext> {
  const context = await getAuthContext();
  if (!context) throw ApiError.unauthorized();
  return context;
}

/**
 * Confine a privileged user who has not yet set up a second factor to the
 * account screen. Call this from every page except `/account` itself.
 *
 * It lives here rather than in the app layout because `/account` is inside that
 * layout — redirecting from there would loop. Enforcement is per page so the
 * account screen stays reachable while everything else sends the user to it.
 */
export function assertMfaEnrollmentComplete(context: AuthContext): void {
  if (context.session.mfaEnrollmentRequired) redirect("/account");
}

/** Throw 403 unless the current user holds the permission. */
export function requirePermission(context: AuthContext, permission: PermissionKey): void {
  // Sessions awaiting password change are restricted to /auth/password only.
  if (context.session.mustChangePassword) {
    throw ApiError.forbidden(
      "You must change your temporary password before continuing",
      "PASSWORD_CHANGE_REQUIRED",
    );
  }
  // Privileged sessions granted only so the user can enroll a second factor are
  // restricted to the account screen — enrolling is done in the browser against
  // Firebase, so nothing else may run until it is done.
  if (context.session.mfaEnrollmentRequired) {
    throw ApiError.forbidden(
      "You must set up two-factor authentication before continuing",
      "MFA_ENROLLMENT_REQUIRED",
    );
  }
  if (!rolesHavePermission(context.user.roles, permission)) {
    throw ApiError.forbidden(`Missing permission: ${permission}`);
  }
}

/**
 * CSRF + Origin validation for state-changing requests (login bootstrap is the
 * exception — it is protected by Origin checking alone).
 */
export async function assertCsrfAndOrigin(): Promise<void> {
  const headerStore = await headers();
  const origin = headerStore.get("origin");
  if (!isTrustedOrigin(origin, serverEnv.appUrl, requestOrigin(headerStore))) {
    throw ApiError.forbidden("Untrusted origin");
  }

  const cookieStore = await cookies();
  const headerToken = headerStore.get(CSRF_HEADER);
  // Accept either first-party cookie name so a stale cookie from the other
  // scheme (http vs https) cannot lock a user out of every write.
  const cookieTokens = [
    cookieStore.get(csrfCookieName(true))?.value ?? null,
    cookieStore.get(csrfCookieName(false))?.value ?? null,
  ];
  if (!verifyCsrfAny(headerToken, cookieTokens)) {
    throw ApiError.forbidden("Invalid CSRF token");
  }
}
