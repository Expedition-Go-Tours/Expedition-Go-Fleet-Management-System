import { COLLECTIONS } from "@/lib/db/collections";
import { getAdminDb } from "@/lib/firebase/admin";

/*
 * Append-only audit log. Security events and business audit share this sink but
 * keep distinct `eventType` values.
 *
 * Never pass secrets here: no passwords, ID tokens, cookies, session tokens,
 * MFA codes, invite/reset links, or signed document URLs.
 */

export const AUDIT_EVENTS = {
  SIGN_IN_SUCCEEDED: "auth.sign_in.succeeded",
  SIGN_IN_FAILED: "auth.sign_in.failed",
  SESSION_CREATED: "auth.session.created",
  SESSION_REVOKED: "auth.session.revoked",
  LOGOUT: "auth.logout",
  INVITE_CREATED: "user.invite.created",
  INVITE_ACCEPTED: "user.invite.accepted",
  USER_UPDATED: "user.updated",
  USER_ROLE_ASSIGNED: "user.role.assigned",
  USER_STATUS_CHANGED: "user.status.changed",
  PASSWORD_CHANGED: "user.password.changed",
  PASSWORD_RESET: "user.password.reset",
  MFA_ENROLLED: "auth.mfa.enrolled",
  MFA_REMOVED: "auth.mfa.removed",
  AUTHORIZATION_DENIED: "authz.denied",
  VEHICLE_CREATED: "vehicle.created",
  VEHICLE_UPDATED: "vehicle.updated",
  VEHICLE_STATUS_CHANGED: "vehicle.status.changed",
  REPORT_CREATED: "report.created",
  REPORT_STATUS_CHANGED: "report.status.changed",
  WORK_ORDER_CREATED: "work_order.created",
  WORK_ORDER_UPDATED: "work_order.updated",
  WORK_ORDER_STATUS_CHANGED: "work_order.status.changed",
  EXPENSE_CREATED: "expense.created",
  EXPENSE_STATUS_CHANGED: "expense.status.changed",
  EXPENSE_DELETED: "expense.deleted",
  PROVIDER_CREATED: "provider.created",
  PROVIDER_UPDATED: "provider.updated",
  ODOMETER_RECORDED: "odometer.recorded",
  ODOMETER_CORRECTED: "odometer.corrected",
  SCHEDULE_CREATED: "schedule.created",
  SCHEDULE_UPDATED: "schedule.updated",
  SERVICE_RECORDED: "service.recorded",
  SERVICE_CORRECTED: "service.corrected",
  SERVICE_DELETED: "service.deleted",
  WORK_ORDER_WAITED: "work_order.waited",
  WORK_ORDER_VERIFIED: "work_order.verified",
  ISSUE_TRIAGED: "issue.triaged",
  ISSUE_CLOSED: "issue.closed",
  ISSUE_RECLASSIFIED: "issue.reclassified",
  SAFETY_HOLD_APPLIED: "safety_hold.applied",
  SAFETY_HOLD_RELEASED: "safety_hold.released",
  INCIDENT_CREATED: "incident.created",
  INCIDENT_UPDATED: "incident.updated",
  ASSIGNMENT_CREATED: "assignment.created",
  ASSIGNMENT_STARTED: "assignment.started",
  ASSIGNMENT_ENDED: "assignment.ended",
  TRIP_CREATED: "trip.created",
  TRIP_UPDATED: "trip.updated",
  TRIP_COMPLETED: "trip.completed",
  TRIP_CANCELLED: "trip.cancelled",
  TRIP_ROUTE_CALCULATED: "trip.route.calculated",
  SAVED_LOCATION_CREATED: "savedLocation.created",
  SAVED_LOCATION_UPDATED: "savedLocation.updated",
  INSPECTION_SUBMITTED: "inspection.submitted",
  DOCUMENT_UPLOADED: "document.uploaded",
  DOCUMENT_UPDATED: "document.updated",
  FUEL_RECORDED: "fuel.recorded",
  FUEL_CORRECTED: "fuel.corrected",
  FUEL_DELETED: "fuel.deleted",
  AUDIT_READ: "audit.read",
  EXPORT_GENERATED: "export.generated",
} as const;

export type AuditEventType = (typeof AUDIT_EVENTS)[keyof typeof AUDIT_EVENTS];

export interface AuditEventInput {
  eventType: AuditEventType;
  actorId?: string;
  entityType?: string;
  entityId?: string;
  before?: unknown;
  after?: unknown;
  reason?: string;
  requestId?: string;
  outcome?: "SUCCESS" | "FAILURE";
}

/** Trim/whitelist untrusted strings to reduce log-injection risk. */
function sanitize(value: string | undefined): string | undefined {
  return value?.replace(/[\r\n]+/g, " ").slice(0, 500);
}

/**
 * Write an audit event within an existing Firestore transaction.
 * This ensures the audit event is atomic with the business changes:
 * if the transaction retries, the audit event is not duplicated;
 * if the transaction fails, the audit event is rolled back.
 *
 * Use this for all transactional business events (trip completion,
 * vehicle updates, etc.) where audit integrity is critical.
 */
export function writeAuditEventInTx(
  tx: import("firebase-admin/firestore").Transaction,
  event: AuditEventInput,
): void {
  const db = getAdminDb();
  const ref = db.collection(COLLECTIONS.auditLogs).doc(); // auto-generated ID
  tx.set(ref, {
    eventType: event.eventType,
    actorId: event.actorId ?? null,
    entityType: sanitize(event.entityType) ?? null,
    entityId: sanitize(event.entityId) ?? null,
    before: event.before ?? null,
    after: event.after ?? null,
    reason: sanitize(event.reason) ?? null,
    requestId: sanitize(event.requestId) ?? null,
    outcome: event.outcome ?? "SUCCESS",
    createdAt: new Date().toISOString(),
  });
}

/**
 * Write an audit event outside a transaction (best-effort).
 * Use this ONLY for events where losing the event is explicitly acceptable
 * (e.g., sign-in attempts, authorization denials).
 * For business-critical events, use writeAuditEventInTx within the transaction.
 */
export async function writeAuditEvent(event: AuditEventInput): Promise<void> {
  const { FieldValue } = await import("firebase-admin/firestore");
  try {
    await getAdminDb()
      .collection(COLLECTIONS.auditLogs)
      .add({
        eventType: event.eventType,
        actorId: event.actorId ?? null,
        entityType: sanitize(event.entityType) ?? null,
        entityId: sanitize(event.entityId) ?? null,
        before: event.before ?? null,
        after: event.after ?? null,
        reason: sanitize(event.reason) ?? null,
        requestId: sanitize(event.requestId) ?? null,
        outcome: event.outcome ?? "SUCCESS",
        createdAt: FieldValue.serverTimestamp(),
      });
  } catch (error) {
    // An audit-write outage must not take down the request path, but it must be
    // visible to operators.
    console.error("[audit] failed to write event", event.eventType, error);
  }
}
