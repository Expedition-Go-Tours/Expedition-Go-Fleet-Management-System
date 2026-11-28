import { invalidateUserData } from "@/lib/cache/invalidation";
import { randomUUID } from "node:crypto";

import { cookies } from "next/headers";
import { NextRequest } from "next/server";

import { ApiError, jsonOk, toErrorResponse } from "@/lib/api/errors";
import { clearRateLimit, clientAddress, enforceRateLimit, RATE_LIMITS } from "@/lib/api/rate-limit";
import { generateCsrfToken, isTrustedOrigin, requestOrigin } from "@/lib/auth/csrf";
import { secureCookies } from "@/lib/auth/guards";
import { decideMfa, hasEnrolledMfaFactor } from "@/lib/auth/mfa";
import { permissionsForRoles } from "@/lib/auth/permissions";
import {
  csrfCookieName,
  csrfCookieOptions,
  generateSessionToken,
  hashSessionToken,
  isPrivileged,
  SESSION_COOKIE_MAX_AGE_SECONDS,
  sessionCookieName,
  sessionCookieOptions,
} from "@/lib/auth/session";
import { toPublicUser } from "@/lib/auth/types";
import { serverEnv } from "@/lib/env";
import { getAdminAuth } from "@/lib/firebase/admin";
import { AUDIT_EVENTS, writeAuditEvent } from "@/lib/repos/audit";
import { createSession } from "@/lib/repos/sessions";
import { getUserByFirebaseUid, touchLastLogin } from "@/lib/repos/users";

/** How old a Firebase ID token's auth_time may be for session establishment. */
const MAX_AUTH_AGE_SECONDS = 5 * 60;

/**
 * POST /api/v1/auth/session
 * Exchanges a short-lived Firebase ID token for an opaque application session.
 *
 * The browser signs in via the Firebase client SDK, then posts the ID token
 * here. On success the session token is set in an HttpOnly cookie and the
 * client discards its Firebase auth state.
 */
export async function POST(request: NextRequest) {
  const requestId = randomUUID();
  try {
    // Sign-in is the credential-stuffing target — throttle before doing any
    // token verification or database work.
    enforceRateLimit(`signin:${clientAddress(request)}`, RATE_LIMITS.signIn);

    const origin = request.headers.get("origin");
    if (origin && !isTrustedOrigin(origin, serverEnv.appUrl, requestOrigin(request.headers))) {
      throw ApiError.forbidden("Untrusted origin");
    }

    const body: unknown = await request.json().catch(() => null);
    const idToken = (body as { idToken?: unknown } | null)?.idToken;
    if (typeof idToken !== "string" || idToken.length === 0) {
      throw ApiError.badRequest("Missing ID token");
    }

    const decoded = await getAdminAuth()
      .verifyIdToken(idToken, true)
      .catch(() => null);
    if (!decoded) {
      await writeAuditEvent({
        eventType: AUDIT_EVENTS.SIGN_IN_FAILED,
        requestId,
        outcome: "FAILURE",
      });
      throw ApiError.unauthorized("Invalid or expired token");
    }

    // Sessions must be minted from a recent authentication.
    const nowSeconds = Math.floor(Date.now() / 1000);
    if (nowSeconds - decoded.auth_time > MAX_AUTH_AGE_SECONDS) {
      throw ApiError.unauthorized("Token is not recent; please sign in again");
    }

    const user = await getUserByFirebaseUid(decoded.uid);
    if (!user) {
      await writeAuditEvent({
        eventType: AUDIT_EVENTS.SIGN_IN_FAILED,
        requestId,
        outcome: "FAILURE",
      });
      throw ApiError.forbidden("No account exists for this user");
    }
    if (user.status === "SUSPENDED" || user.status === "DISABLED") {
      await writeAuditEvent({
        eventType: AUDIT_EVENTS.SIGN_IN_FAILED,
        actorId: user.id,
        requestId,
        outcome: "FAILURE",
      });
      throw ApiError.forbidden("This account is not active");
    }

    // Determine if this is a temp-password onboarding session.
    const passwordChangeRequired = user.status === "INVITED" || Boolean(user.mustChangePassword);

    // MFA policy: privileged roles (ADMIN/OPERATIONS) cannot establish a session
    // without MFA. The decision table lives in `decideMfa` — notably, a
    // privileged user with no enrolled factor gets a restricted session so they
    // can enroll one, rather than being locked out forever.
    const privileged = isPrivileged(user.roles);
    const secondFactor = (
      decoded as {
        firebase?: { sign_in_second_factor?: string };
      }
    ).firebase?.sign_in_second_factor;
    const mfaSatisfied = typeof secondFactor === "string" && secondFactor.length > 0;

    // Only query Firebase when the answer can actually change the outcome.
    const mfaApplies = privileged && serverEnv.requireMfa && !passwordChangeRequired;
    const mfaDecision = decideMfa({
      privileged,
      mfaSatisfied,
      hasFactor: mfaApplies ? await hasEnrolledMfaFactor(decoded.uid) : false,
      passwordChangeRequired,
      requireMfa: serverEnv.requireMfa,
    });
    if (mfaDecision === "reject") {
      throw ApiError.forbidden("Multi-factor authentication is required", "MFA_REQUIRED");
    }
    const mfaEnrollmentRequired = mfaDecision === "enroll";

    // Mint the opaque session. Sessions are indefinite: no idle or absolute
    // deadline is stored — only revocation (logout, disable, password change)
    // ends them.
    const secure = secureCookies();
    const sessionToken = generateSessionToken();
    const tokenHash = hashSessionToken(sessionToken, serverEnv.sessionSecret);
    const now = new Date();

    await createSession({
      tokenHash,
      userId: user.id,
      createdAt: now,
      lastSeenAt: now,
      mfaSatisfied,
      mustChangePassword: passwordChangeRequired,
      mfaEnrollmentRequired,
      userAgentLabel: coarseUserAgent(request.headers.get("user-agent")),
    });

    // A successful sign-in does not consume the failure budget — otherwise a
    // whole office behind one address would lock itself out just by logging in.
    clearRateLimit(`signin:${clientAddress(request)}`);

    const csrfToken = generateCsrfToken();
    const cookieStore = await cookies();
    cookieStore.set(
      sessionCookieName(secure),
      sessionToken,
      sessionCookieOptions(SESSION_COOKIE_MAX_AGE_SECONDS, secure),
    );
    cookieStore.set(
      csrfCookieName(secure),
      csrfToken,
      csrfCookieOptions(secure, SESSION_COOKIE_MAX_AGE_SECONDS),
    );

    await touchLastLogin(user.id);
    await writeAuditEvent({
      eventType: AUDIT_EVENTS.SIGN_IN_SUCCEEDED,
      actorId: user.id,
      requestId,
    });
    await writeAuditEvent({
      eventType: AUDIT_EVENTS.SESSION_CREATED,
      actorId: user.id,
      requestId,
    });

    invalidateUserData();
    return jsonOk({
      user: toPublicUser(user),
      permissions:
        passwordChangeRequired || mfaEnrollmentRequired ? [] : [...permissionsForRoles(user.roles)],
      csrfToken,
      passwordChangeRequired,
      mfaEnrollmentRequired,
    });
  } catch (error) {
    return toErrorResponse(error);
  }
}

/** A coarse "label" for the session registry — never the full user agent. */
function coarseUserAgent(ua: string | null): string {
  if (!ua) return "unknown";
  if (/iPhone|iPad/.test(ua)) return "ios";
  if (/Android/.test(ua)) return "android";
  if (/Macintosh/.test(ua)) return "mac";
  if (/Windows/.test(ua)) return "windows";
  if (/Linux/.test(ua)) return "linux";
  return "other";
}
