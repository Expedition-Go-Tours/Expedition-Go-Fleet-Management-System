import { invalidateUserData } from "@/lib/cache/invalidation";
import { randomUUID } from "node:crypto";

import { FieldValue } from "firebase-admin/firestore";
import { NextRequest } from "next/server";

import { ApiError, jsonOk, toErrorResponse } from "@/lib/api/errors";
import { clientAddress, enforceRateLimit, RATE_LIMITS } from "@/lib/api/rate-limit";
import { assertCsrfAndOrigin, requireAuthContext, requirePermission } from "@/lib/auth/guards";
import { generateTempPassword } from "@/lib/auth/passwords";
import { PERMISSIONS } from "@/lib/auth/permissions";
import { toPublicUser } from "@/lib/auth/types";
import { COLLECTIONS } from "@/lib/db/collections";
import { getAdminAuth, getAdminDb } from "@/lib/firebase/admin";
import { AUDIT_EVENTS, writeAuditEvent } from "@/lib/repos/audit";
import { revokeSessionsForUser } from "@/lib/repos/sessions";
import { getUserById } from "@/lib/repos/users";

export const runtime = "nodejs";

/**
 * POST /api/v1/users/[id]/password/reset
 * Issue a fresh temporary password when an employee forgets theirs.
 *
 * Firebase Auth never stores a recoverable password, so the only safe
 * equivalent to "showing" it is setting a new one. The plaintext is returned
 * exactly once here, the user's sessions are revoked, and `mustChangePassword`
 * forces a real password at their next sign-in. Nothing secret is audited.
 */
export async function POST(request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const requestId = randomUUID();
  try {
    // Same bound as issuing an invite: this mints fresh credentials.
    enforceRateLimit(`invite:${clientAddress(request)}`, RATE_LIMITS.invite);
    await assertCsrfAndOrigin();

    const context = await requireAuthContext();
    requirePermission(context, PERMISSIONS.USER_INVITE);

    const { id } = await params;
    const target = await getUserById(id);
    if (!target) throw ApiError.notFound("User not found");
    if (target.status === "DISABLED") {
      throw ApiError.badRequest("Re-enable the account before resetting its password");
    }

    const tempPassword = generateTempPassword();

    await getAdminAuth().updateUser(target.firebaseUid, { password: tempPassword });
    await getAdminDb()
      .collection(COLLECTIONS.users)
      .doc(id)
      .update({ mustChangePassword: true, updatedAt: FieldValue.serverTimestamp() });
    await revokeSessionsForUser(id, "password reset by admin");

    await writeAuditEvent({
      eventType: AUDIT_EVENTS.PASSWORD_RESET,
      actorId: context.user.id,
      entityType: "user",
      entityId: id,
      after: { email: target.email, mustChangePassword: true },
      requestId,
    });

    invalidateUserData();
    return jsonOk({
      user: toPublicUser({ ...target, mustChangePassword: true }),
      tempPassword,
    });
  } catch (error) {
    return toErrorResponse(error);
  }
}
