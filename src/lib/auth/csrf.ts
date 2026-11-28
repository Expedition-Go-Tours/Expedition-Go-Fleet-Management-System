import { randomBytes, timingSafeEqual } from "node:crypto";

/*
 * CSRF protection: a double-submit token combined with strict Origin checks.
 * The token is issued alongside the session, stored in a readable cookie, and
 * echoed by the client in the `x-csrf-token` header on every state-changing
 * request. SameSite=Lax is defense in depth, not the only control.
 */

export function generateCsrfToken(): string {
  return randomBytes(32).toString("base64url");
}

/** Constant-time string comparison. */
export function safeEqual(a: string, b: string): boolean {
  const bufferA = Buffer.from(a);
  const bufferB = Buffer.from(b);
  if (bufferA.length !== bufferB.length) return false;
  return timingSafeEqual(bufferA, bufferB);
}

/** Origin of the request itself, derived from proxy-aware host/proto headers. */
export function requestOrigin(headers: Headers): string | null {
  const host =
    headers.get("x-forwarded-host")?.split(",")[0]?.trim() ?? headers.get("host")?.trim() ?? null;
  if (!host) return null;

  const proto =
    headers.get("x-forwarded-proto")?.split(",")[0]?.trim() ||
    (/^(localhost|127\.0\.0\.1|\[::1\])(:|$)/.test(host) ? "http" : "https");

  try {
    return new URL(`${proto}://${host}`).origin;
  } catch {
    return null;
  }
}

/**
 * Exact-origin match of a request Origin against the app's own origin.
 *
 * The configured `appUrl` is still trusted, but so is the origin the request
 * actually arrived on: the frontend and API share a host, so a stale
 * `NEXT_PUBLIC_APP_URL` (for example the localhost default on a Vercel
 * deployment) must not lock everyone out. A cross-site request carries a
 * different Origin and is still rejected.
 */
export function isTrustedOrigin(
  origin: string | null,
  appUrl: string,
  ownOrigin?: string | null,
): boolean {
  if (!origin) return false;

  let candidate: string;
  try {
    candidate = new URL(origin).origin;
  } catch {
    return false;
  }

  for (const trusted of [appUrl, ownOrigin]) {
    if (!trusted) continue;
    try {
      if (new URL(trusted).origin === candidate) return true;
    } catch {
      // An invalid configured URL must not prevent the request origin matching.
    }
  }
  return false;
}

/** Validate the double-submit pair. */
export function verifyCsrf(headerToken: string | null, cookieToken: string | null): boolean {
  if (!headerToken || !cookieToken) return false;
  return safeEqual(headerToken, cookieToken);
}

/**
 * Validate the header against any of the candidate cookie values.
 *
 * A browser that has visited both a secure (https) and a non-secure (http)
 * deployment can hold both the `__Host-` and the plain CSRF cookie at once.
 * Accepting either first-party value keeps writes working across schemes; the
 * protection is unchanged because a custom `x-csrf-token` header cannot be
 * forged cross-origin, and both cookies are first-party only.
 */
export function verifyCsrfAny(
  headerToken: string | null,
  cookieTokens: readonly (string | null)[],
): boolean {
  return cookieTokens.some((cookieToken) => verifyCsrf(headerToken, cookieToken));
}
